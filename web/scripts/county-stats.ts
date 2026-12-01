/**
 * Regenerate `src/lib/data/county-stats.json`: each county's land area and
 * population, keyed by the FIPS ids `us-atlas` draws.
 *
 * Land area is ALAND (square meters) from the Census Gazetteer; population is
 * the latest Census Bureau county estimate. `us-atlas` 3.0.1 still draws the
 * eight Connecticut counties that the Census replaced with planning regions in
 * 2022, and Alaska's Valdez-Cordova Census Area, split in 2019. Connecticut
 * falls back to the last vintage that has those counties (2021); Valdez-Cordova
 * is the sum of the two areas it became, which cover exactly the same land.
 *
 * Run with `bun county-stats` from `web/`. Needs network access and `unzip`.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Topology } from "topojson-specification";

/** One county's numbers before they are written out. */
interface CountyNumbers {
  /** Land area in square meters. */
  landArea: number;
  /** Resident population estimate. */
  population: number;
}

const GAZETTEER_LATEST =
  "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_counties_national.zip";
const GAZETTEER_FALLBACK =
  "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2021_Gazetteer/2021_Gaz_counties_national.zip";
const POPULATION_LATEST =
  "https://www2.census.gov/programs-surveys/popest/datasets/2020-2025/counties/totals/co-est2025-alldata.csv";
const POPULATION_FALLBACK =
  "https://www2.census.gov/programs-surveys/popest/datasets/2020-2021/counties/totals/co-est2021-alldata.csv";

/** Counties `us-atlas` draws whole that the Census now publishes in parts. */
const SPLIT_COUNTIES: Record<string, readonly string[]> = {
  "02261": ["02063", "02066"],
};

const here = new URL(".", import.meta.url);
const atlasPath = new URL(
  "../node_modules/us-atlas/counties-albers-10m.json",
  here,
);
const outputPath = new URL("../src/lib/data/county-stats.json", here);
const scratch = mkdtempSync(join(tmpdir(), "county-stats-"));

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  } else {
    return new Uint8Array(await response.arrayBuffer());
  }
}

async function unzippedText(url: string): Promise<string> {
  const zipPath = join(scratch, url.split("/").at(-1) ?? "download.zip");
  writeFileSync(zipPath, await download(url));
  const unzip = spawnSync("unzip", ["-p", zipPath], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (unzip.status !== 0) {
    throw new Error(`unzip ${zipPath}: ${unzip.stderr}`);
  } else {
    return unzip.stdout;
  }
}

/** Parse a Gazetteer file (pipe- or tab-separated) into FIPS -> ALAND. */
function parseGazetteer(text: string): Map<string, number> {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  const delimiter = lines[0].includes("|") ? "|" : "\t";
  const header = lines[0].split(delimiter).map((name) => name.trim());
  const geoidColumn = header.indexOf("GEOID");
  const landColumn = header.indexOf("ALAND");
  if (geoidColumn < 0 || landColumn < 0) {
    throw new Error(`unexpected Gazetteer header: ${header.join(",")}`);
  }
  const landAreas = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const cells = line.split(delimiter).map((cell) => cell.trim());
    landAreas.set(cells[geoidColumn], Number(cells[landColumn]));
  }
  return landAreas;
}

/** Parse a county estimates file into FIPS -> its newest estimate. */
function parsePopulation(text: string): Map<string, number> {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  const header = lines[0].split(",");
  const estimateColumns = header
    .map((name, index) => ({ name, index }))
    .filter(({ name }) => /^POPESTIMATE\d{4}$/.test(name));
  const newest = estimateColumns.at(-1);
  if (!newest) {
    throw new Error("no POPESTIMATE column");
  }
  const levelColumn = header.indexOf("SUMLEV");
  const stateColumn = header.indexOf("STATE");
  const countyColumn = header.indexOf("COUNTY");
  const populations = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const cells = line.split(",");
    if (cells[levelColumn] === "050") {
      populations.set(
        cells[stateColumn] + cells[countyColumn],
        Number(cells[newest.index]),
      );
    }
  }
  console.log(`${newest.name}: ${populations.size} counties`);
  return populations;
}

function lookup(
  fips: string,
  sources: readonly Map<string, number>[],
): number | undefined {
  for (const source of sources) {
    const parts = SPLIT_COUNTIES[fips];
    if (source.has(fips)) {
      return source.get(fips);
    } else if (parts?.every((part) => source.has(part))) {
      return parts.reduce((total, part) => total + (source.get(part) ?? 0), 0);
    }
  }
  return undefined;
}

const atlas = JSON.parse(readFileSync(atlasPath, "utf8")) as Topology;
const countiesObject = atlas.objects.counties;
if (countiesObject.type !== "GeometryCollection") {
  throw new Error("us-atlas counties is not a GeometryCollection");
}
const atlasIds = countiesObject.geometries
  .map((geometry) => String(geometry.id))
  .sort();

const landSources = [
  parseGazetteer(await unzippedText(GAZETTEER_LATEST)),
  parseGazetteer(await unzippedText(GAZETTEER_FALLBACK)),
];
const populationSources = [
  parsePopulation(
    new TextDecoder("latin1").decode(await download(POPULATION_LATEST)),
  ),
  parsePopulation(
    new TextDecoder("latin1").decode(await download(POPULATION_FALLBACK)),
  ),
];

const numbers: Record<string, CountyNumbers> = {};
const missing: string[] = [];
for (const fips of atlasIds) {
  const landArea = lookup(fips, landSources);
  const population = lookup(fips, populationSources);
  if (landArea === undefined || population === undefined) {
    missing.push(fips);
  } else {
    numbers[fips] = { landArea, population };
  }
}
if (missing.length > 0) {
  throw new Error(`no numbers for ${missing.join(", ")}`);
}

const output = {
  sources: {
    landArea: [GAZETTEER_LATEST, GAZETTEER_FALLBACK],
    population: [POPULATION_LATEST, POPULATION_FALLBACK],
  },
  // [land area in square meters, population], one pair per county.
  counties: Object.fromEntries(
    atlasIds.map((fips) => [
      fips,
      [numbers[fips].landArea, numbers[fips].population],
    ]),
  ),
};
writeFileSync(outputPath, `${JSON.stringify(output)}\n`);
console.log(`wrote ${atlasIds.length} counties to ${outputPath.pathname}`);
