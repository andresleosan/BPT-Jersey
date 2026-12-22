/**
 * Jersey, from the public-domain Natural Earth coastline (1:10m), with the two streets the academy
 * trains on. Longitude is scaled by the cosine of the latitude so the island keeps its shape.
 */
const coast = [
  [-2.082672, 49.26024],
  [-2.06786, 49.250678],
  [-2.02066, 49.235256],
  [-2.021962, 49.225491],
  [-2.017323, 49.221381],
  [-2.011871, 49.215277],
  [-2.00829, 49.21247],
  [-2.016998, 49.207221],
  [-2.020985, 49.200751],
  [-2.022043, 49.19245],
  [-2.021962, 49.181383],
  [-2.024526, 49.171332],
  [-2.031158, 49.171454],
  [-2.040028, 49.175727],
  [-2.049224, 49.17829],
  [-2.079986, 49.178697],
  [-2.096995, 49.183661],
  [-2.120229, 49.199164],
  [-2.128896, 49.20307],
  [-2.137929, 49.205634],
  [-2.144846, 49.205634],
  [-2.152943, 49.199937],
  [-2.160634, 49.190741],
  [-2.168691, 49.17829],
  [-2.177154, 49.180162],
  [-2.189687, 49.189114],
  [-2.200103, 49.191962],
  [-2.202952, 49.190416],
  [-2.223378, 49.184719],
  [-2.233632, 49.184516],
  [-2.226471, 49.206],
  [-2.233225, 49.228502],
  [-2.242014, 49.247952],
  [-2.241119, 49.26024],
  [-2.22936, 49.263007],
  [-2.215199, 49.26024],
  [-2.196278, 49.253404],
  [-2.182729, 49.254055],
  [-2.172353, 49.256252],
  [-2.162709, 49.260403],
  [-2.151682, 49.267035],
  [-2.143788, 49.261868],
  [-2.121978, 49.258287],
  [-2.110666, 49.253404],
  [-2.103871, 49.258205],
  [-2.097564, 49.25967],
] as const;

const west = -2.2475;
const north = 49.2715;
const scale = 4200;
const project = ([lon, lat]: readonly [number, number]) =>
  [(lon - west) * Math.cos((49.21 * Math.PI) / 180) * scale, (north - lat) * scale] as const;

/** Closed curve through the points, so the coarse coastline reads as a coast and not a polygon. */
const points = coast.map(project);
const at = (index: number) => points[(index + points.length) % points.length]!;
const outline = `${points
  .map((point, index) => {
    const next = at(index + 1);
    const before = at(index - 1);
    const after = at(index + 2);
    const handles = [
      point[0] + (next[0] - before[0]) / 7,
      point[1] + (next[1] - before[1]) / 7,
      next[0] - (after[0] - point[0]) / 7,
      next[1] - (after[1] - point[1]) / 7,
      next[0],
      next[1],
    ].map((value) => value.toFixed(1));
    return `${index ? "" : `M${point[0].toFixed(1)} ${point[1].toFixed(1)}`}C${handles.join(" ")}`;
  })
  .join("")}Z`;

// This coastline is generalised and cuts St Helier short: Town (49.1841, -2.1068) would fall in the
// bay, so its pin stands on the nearest shore.
const pins = [
  { key: "west", label: "West", at: project([-2.1862, 49.2064]) },
  { key: "town", label: "Town", at: project([-2.0984, 49.1896]) },
] as const;

export function Island() {
  return (
    <svg
      aria-label="Map of Jersey: Town is in St Helier on the south coast, West is in St Peter"
      className="island"
      data-r="draw"
      role="img"
      viewBox="0 0 690 445"
    >
      <path d={outline} pathLength={1} />
      {pins.map((pin) => (
        <g data-pin={pin.key} key={pin.key} transform={`translate(${pin.at[0]} ${pin.at[1]})`}>
          <circle r="11" />
          <text x="20" y="8">
            {pin.label}
          </text>
        </g>
      ))}
    </svg>
  );
}
