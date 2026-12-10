"""Build the Ukraine waterbody catalog from Geofabrik's OSM water area layer."""

import argparse
import base64
import gzip
import json
import re
import shutil
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import datetime
from math import ceil, floor
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.request import Request, urlopen
from zipfile import ZipFile

import shapefile
from shapely import make_valid
from shapely.geometry import shape


SOURCE = "https://download.geofabrik.de/europe/ukraine/ukraine-latest-free.shp.zip"
LAYER = "gis_osm_water_a_free_1"
OUTPUT = Path(__file__).resolve().parents[1] / "web" / "water-bodies"
PRECISION = 1_000_000
CELL_SIZE = PRECISION // 2


def range_response(url, byte_range):
    request = Request(url, headers={
        "Range": f"bytes={byte_range}",
        "User-Agent": "Forest Watch waterbody catalog builder",
    })
    response = urlopen(request, timeout=60)
    content_range = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.headers.get("Content-Range", ""))
    if response.status != 206 or content_range is None:
        response.close()
        raise ValueError("Geofabrik did not return a ZIP byte range")
    return response, tuple(map(int, content_range.groups()))


def snapshot_date(location):
    match = re.search(r"ukraine-(\d{6})-free\.shp\.zip$", str(location))
    if not match:
        raise ValueError("Use a dated Ukraine archive filename or provide --snapshot")
    return datetime.strptime(match[1], "%y%m%d").date().isoformat()


@contextmanager
def download_water_layer():
    # Put the ZIP directory and the requested entries at their original offsets
    # in a sparse temporary file. ZipFile can then validate each entry's CRC.
    with NamedTemporaryFile() as archive:
        response, (start, end, total) = range_response(SOURCE, "-65557")
        with response:
            dated_url = response.url
            if end != total - 1:
                raise ValueError("Geofabrik did not return the ZIP directory range")
            archive.seek(start)
            shutil.copyfileobj(response, archive)
        if archive.tell() != total:
            raise ValueError("Incomplete ZIP directory download")
        archive.flush()

        with ZipFile(archive) as directory:
            first = directory.getinfo(f"{LAYER}.dbf").header_offset
            last = directory.getinfo(f"{LAYER}.shp").header_offset
            next_header = min(entry.header_offset for entry in directory.infolist() if entry.header_offset > last)
        response, span = range_response(dated_url, f"{first}-{next_header - 1}")
        with response:
            if span != (first, next_header - 1, total):
                raise ValueError("Unexpected water layer ZIP range")
            archive.seek(first)
            shutil.copyfileobj(response, archive)
        if archive.tell() != next_header:
            raise ValueError("Incomplete water layer download")
        archive.flush()
        yield archive, snapshot_date(dated_url)


def polygon_geometry(feature):
    geometry = shape(feature.__geo_interface__)
    if geometry.is_valid:
        return geometry
    repaired = make_valid(geometry)
    if repaired.geom_type in {"Polygon", "MultiPolygon"}:
        return repaired
    return max(
        (part for part in getattr(repaired, "geoms", ()) if part.area > 0),
        key=lambda part: part.area,
        default=None,
    )


def encode_ring(coords, origin_x, origin_y):
    # Delta-encode quantized positions with signed varints in the polyline alphabet.
    previous = (origin_x, origin_y)
    encoded = []
    for x, y in coords:
        current = (round(x * PRECISION), round(y * PRECISION))
        if current == previous and encoded:
            continue
        for value, last in zip(current, previous):
            delta = value - last
            number = 2 * delta if delta >= 0 else -2 * delta - 1
            while number >= 32:
                encoded.append(chr(63 + 32 + (number & 31)))
                number >>= 5
            encoded.append(chr(63 + number))
        previous = current
    return "".join(encoded)


def encode_geometry(geometry, origin_x, origin_y):
    polygons = geometry.geoms if geometry.geom_type == "MultiPolygon" else [geometry]
    return [
        [encode_ring(ring.coords, origin_x, origin_y) for ring in (polygon.exterior, *polygon.interiors)]
        for polygon in polygons
    ]


def read_water_bodies(archive):
    cells = defaultdict(list)
    classes = Counter()
    excluded = Counter()
    invalid = 0
    with ZipFile(archive) as source, TemporaryDirectory() as layer:
        for suffix in ("dbf", "shp"):
            source.extract(f"{LAYER}.{suffix}", layer)
        with shapefile.Reader(str(Path(layer) / LAYER), encoding="utf-8") as reader:
            source_count = reader.numRecords
            for item in reader.iterShapeRecords(fields=["fclass", "name"]):
                kind = item.record["fclass"]
                if kind in {"dock", "glacier", "wetland"} or kind.startswith("wetland_"):
                    excluded[kind] += 1
                    continue
                geometry = polygon_geometry(item.shape)
                if geometry is None or geometry.is_empty or geometry.area <= 0:
                    invalid += 1
                    continue
                simplified = geometry.simplify(0.000012, preserve_topology=True)
                point = simplified.representative_point()
                grid_x, grid_y = floor(point.x * 2), floor(point.y * 2)
                origin_x, origin_y = grid_x * CELL_SIZE, grid_y * CELL_SIZE
                west, south, east, north = simplified.bounds
                bounds = [floor(west * PRECISION), floor(south * PRECISION),
                          ceil(east * PRECISION), ceil(north * PRECISION)]
                name = (item.record["name"] or "").strip()
                classes[kind] += 1
                cells[grid_x, grid_y].append((
                    kind, name, bounds, encode_geometry(simplified, origin_x, origin_y)
                ))
    analyzed_count = sum(classes.values()) + sum(excluded.values()) + invalid
    if analyzed_count != source_count or invalid:
        raise ValueError(f"Processed {analyzed_count:,} of {source_count:,} source records with {invalid:,} unusable polygons")
    return cells, classes, excluded


def write_catalog(cells, classes, snapshot):
    kinds = sorted(classes)
    kind_index = {kind: i for i, kind in enumerate(kinds)}
    index = {
        "source": "OpenStreetMap",
        "version": 2,
        "snapshot": snapshot,
        "count": sum(classes.values()),
        "kinds": kinds,
        "cells": [],
    }
    OUTPUT.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=OUTPUT.parent) as temporary:
        staging = Path(temporary)

        def write_json(name, data):
            (staging / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

        for (x, y), items in sorted(cells.items()):
            rows = [[kind_index[kind], name, bounds, geometry] for kind, name, bounds, geometry in items]
            body = json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode()
            write_json(f"{x}_{y}.json", base64.b64encode(gzip.compress(body, mtime=0)).decode("ascii"))
            columns = list(zip(*(bounds for _, _, bounds, _ in items)))
            extent = [min(columns[0]), min(columns[1]), max(columns[2]), max(columns[3])]
            index["cells"].append([x, y, len(rows), *extent])
        if sum(cell[2] for cell in index["cells"]) != index["count"]:
            raise ValueError("Waterbody catalog count does not match its cells")
        write_json("index.json", index)

        stale_cells = [
            file for file in OUTPUT.glob("*.json")
            if re.fullmatch(r"-?\d+_-?\d+\.json", file.name) and not (staging / file.name).exists()
        ]
        for file in staging.glob("*_*.json"):
            file.replace(OUTPUT / file.name)
        (staging / "index.json").replace(OUTPUT / "index.json")
        for file in stale_cells:
            file.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Use an existing Geofabrik Ukraine shapefile ZIP")
    parser.add_argument("--snapshot", type=lambda value: datetime.strptime(value, "%Y-%m-%d").date().isoformat(),
                        help="Source data date for an existing archive with a generic filename")
    args = parser.parse_args()

    if args.archive:
        snapshot = args.snapshot or snapshot_date(args.archive)
        data = read_water_bodies(args.archive)
    else:
        if args.snapshot:
            parser.error("--snapshot requires --archive")
        with download_water_layer() as (archive, snapshot):
            data = read_water_bodies(archive)
    cells, classes, excluded = data
    if not cells:
        raise ValueError("The water layer contained no usable water areas")
    write_catalog(cells, classes, snapshot)
    print(f"{sum(classes.values()):,} water areas in {len(cells):,} cells ({snapshot}): {dict(sorted(classes.items()))}")
    print(f"Excluded {sum(excluded.values()):,} non-target areas: {dict(sorted(excluded.items()))}")


if __name__ == "__main__":
    main()
