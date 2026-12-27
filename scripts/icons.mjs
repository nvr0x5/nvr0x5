// Rebuilds assets/icons.json from simple-icons (CC0). Run after editing "stack" in config.json.
import { readFile, writeFile } from "node:fs/promises"
const { stack } = JSON.parse(await readFile(new URL("../config.json", import.meta.url)))
const out = {}
for (const slug of stack) {
  const res = await fetch(`https://cdn.simpleicons.org/${slug}`)
  if (!res.ok) throw new Error(`Icon "${slug}": HTTP ${res.status}`)
  const svg = await res.text()
  const color = svg.match(/fill="(#[0-9a-fA-F]{3,6})"/)?.[1]
  const path = svg.match(/ d="([^"]+)"/)?.[1]
  if (!color || !path || !/^[\d\s.,a-zA-Z-]+$/.test(path)) throw new Error(`Icon "${slug}": unexpected SVG`)
  out[slug] = { title: svg.match(/<title>([^<]+)</)?.[1] ?? slug, color, path }
}
await writeFile(new URL("../assets/icons.json", import.meta.url), JSON.stringify(out, null, 1) + "\n")
console.log(Object.keys(out).join(", "))
