# Data sources

Every source is free and needs no API key or account.

## Satellite orbits

**Source:** [CelesTrak](https://celestrak.org) general-perturbations (GP) data, requested in TLE format:

```text
https://celestrak.org/NORAD/elements/gp.php?GROUP=<group>&FORMAT=tle
```

| Group      | Category in the app | Contents                                                          |
| ---------- | ------------------- | ----------------------------------------------------------------- |
| `stations` | station             | ISS, Tiangong and other crewed or visiting craft                  |
| `visual`   | bright              | The 100 or so brightest satellites, the ones you can actually see |
| `weather`  | weather             | Weather satellites (NOAA, MetOp, GOES, Meteor and others)         |
| `starlink` | starlink            | Starlink, only when switched on in the layers panel               |

A satellite in several groups (the ISS is in both `stations` and `visual`) is kept once, under its most
specific category.

**Refresh policy** (`src/data/tleSource.ts`):

1. A cached download younger than **2 hours** is used as is. CelesTrak updates its data a few times a day and
   asks clients not to request the same group more often than that.
2. Otherwise the group is downloaded (8 s timeout) and cached in `localStorage` with its download time.
3. If the download fails, a cached copy up to **14 days** old is used, and the interface says it is offline.
4. If nothing usable is cached, the bundled snapshot `public/data/tle-snapshot.json` is used.

Every line is checked against the TLE modulo-10 checksum before use; malformed lines are skipped and parsing
resynchronises on the next valid entry.

**Accuracy.** SGP4 positions are typically good to about a kilometre at the element set's epoch and degrade
by roughly a few kilometres per day for low orbits, faster for satellites low in the atmosphere. At a range
of 1,000 km, 10 km is about half a degree. The detail card shows each element set's age.

**The bundled snapshot.** It exists for offline use and for hosts that block outside requests. Refresh it
with `npm run data:tle`, which downloads the `stations`, `visual` and `weather` groups from CelesTrak and
validates every line. The copy in this repository (27 satellites, generated on 19 December 2026) was
assembled from the public TLE API at tle.ivanstanojevic.me, a mirror of CelesTrak data, because CelesTrak
itself was not reachable from the build environment. Some of its entries are CelesTrak "supplemental"
element sets, which are marked with the classification `C` in column 8 and are propagated the same way.

## Stars, constellations and the Milky Way

**Source:** the data files of [d3-celestial](https://github.com/ofrohn/d3-celestial) 0.7.35 (BSD 3-Clause),
built from the XHIP Hipparcos compilation, the IAU constellation pages and the Milky Way Outline Catalog.

`scripts/build-sky-catalog.mjs` (run with `npm run data:catalog`) downloads the pinned package with
`npm pack` and writes `src/data/sky-catalog.json`:

| Field            | Format                              | Contents                                                                     |
| ---------------- | ----------------------------------- | ---------------------------------------------------------------------------- |
| `stars`          | `[ra°, dec°, magnitude, B−V][]`     | 5,044 stars to magnitude 6.0, brightest first                                |
| `starNames`      | `{ index: name }`                   | 156 proper names for stars brighter than magnitude 3                         |
| `lines`          | flat `[ra°, dec°, …]` strips        | Constellation stick figures                                                  |
| `constellations` | `[abbreviation, name, ra°, dec°][]` | Label positions for all 88 constellations (Serpens has two parts)            |
| `milkyWay`       | `[ra°, dec°, level][]`              | About 3,000 jittered samples on a 1.5° equal-area grid, brightness level 1–5 |

All positions are J2000 equatorial. The app converts them once into unit vectors in `Float32Array`s. The
Milky Way outlines are nested polygons; the script checks their winding against the galactic centre and
pole before sampling, because spherical point-in-polygon tests depend on it.

## Sun, Moon and planets

Computed on the device with [Astronomy Engine](https://github.com/cosinekitty/astronomy), which implements
VSOP87 for the planets and a lunar theory for the Moon, and includes precession, nutation, aberration,
light-time and refraction. Accuracy is better than an arcminute, far finer than the screen can show.

## Magnetic declination

Computed on the device from NOAA's **World Magnetic Model 2025** (valid November 2024 to November 2029) via
the `geomagnetism` package. The model is evaluated once per day per location.

## Location

GPS through the browser's Geolocation API (a cached fix up to 10 minutes old is accepted). Without GPS, the
app guesses a city from the device's IANA time zone using `src/data/cities.ts`. The location is used only on
the device and stored only in the browser's own storage if you choose one.
