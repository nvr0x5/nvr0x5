// Renders assets/metrics-{dark,light}.svg from public GitHub data. No dependencies.
import { readFile, writeFile } from "node:fs/promises"

const root = new URL("../", import.meta.url)
const readJson = async path => JSON.parse(await readFile(new URL(path, root)))
const config = await readJson("config.json")
const icons = await readJson("assets/icons.json")
const { login, timezone } = config
const token = process.env.GITHUB_TOKEN
const DAY = 86400000

// ---------- data ----------
const headers = { "user-agent": "profile-metrics", ...(token && { authorization: `Bearer ${token}` }) }

async function get(url, options = {}) {
  const res = await fetch(url, { ...options, headers: { ...headers, ...options.headers } })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return res
}
const api = async path => (await get(`https://api.github.com${path}`)).json()
async function apiAll(path, maxPages = 10) {
  const items = []
  for (let page = 1; page <= maxPages; page++) {
    const batch = await api(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`)
    items.push(...batch)
    if (batch.length < 100) break
  }
  return items
}

async function calendar() {
  if (token) {
    const query = `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}`
    const res = await get("https://api.github.com/graphql", { method: "POST", body: JSON.stringify({ query, variables: { login } }) })
    const { data, errors } = await res.json()
    if (errors) throw new Error(errors[0].message)
    return data.user.contributionsCollection.contributionCalendar.weeks
      .flatMap(w => w.contributionDays).map(d => ({ date: d.date, count: d.contributionCount }))
  }
  // Without a token (local preview) read the public contributions page instead.
  const html = await (await fetch(`https://github.com/users/${login}/contributions`)).text()
  const tips = new Map([...html.matchAll(/<tool-tip[^>]*for="([^"]+)"[^>]*>([^<]*)/g)].map(m => [m[1], parseInt(m[2].replace(/,/g, "")) || 0]))
  const days = [...html.matchAll(/data-date="([\d-]+)" id="([^"]+)"/g)].map(m => ({ date: m[1], count: tips.get(m[2]) ?? 0 }))
  if (!days.length) throw new Error("Could not read the contributions page")
  return days.sort((a, b) => a.date.localeCompare(b.date))
}

const user = await api(`/users/${login}`)
const days = await calendar()
const repos = await apiAll(`/users/${login}/repos?type=owner`)
const own = repos.filter(r => !r.fork && r.name.toLowerCase() !== login.toLowerCase())

const languages = {}, commitHours = Array(24).fill(0), commitDays = Array(7).fill(0)
let releases = 0, commits = 0
const since = new Date(Date.now() - 365 * DAY).toISOString()
const local = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "2-digit", hourCycle: "h23" })
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
for (const repo of own) {
  for (const [name, bytes] of Object.entries(await api(`/repos/${repo.full_name}/languages`))) languages[name] = (languages[name] ?? 0) + bytes
  releases += (await apiAll(`/repos/${repo.full_name}/releases`)).length
  if (!repo.size) continue
  for (const c of await apiAll(`/repos/${repo.full_name}/commits?since=${since}`)) {
    if (c.author?.login?.toLowerCase() !== login.toLowerCase()) continue
    const parts = Object.fromEntries(local.formatToParts(new Date(c.commit.author.date)).map(p => [p.type, p.value]))
    commitHours[+parts.hour]++
    commitDays[WEEK.indexOf(parts.weekday)]++
    commits++
  }
}
const avatarRes = await get(`${user.avatar_url}&s=96`)
const avatar = `data:${avatarRes.headers.get("content-type")};base64,${Buffer.from(await avatarRes.arrayBuffer()).toString("base64")}`

const sum = list => list.reduce((a, b) => a + b, 0)
const totalBytes = sum(Object.values(languages)) || 1
const topLanguages = Object.entries(languages).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, b]) => ({ name, share: b / totalBytes }))
let best = 0, run = 0
for (const d of days) best = Math.max(best, run = d.count ? run + 1 : 0)
// Today may simply not have a contribution yet, so it does not break the streak.
let i = days.length - 1, streak = 0
if (i >= 0 && !days[i].count) i--
while (i >= 0 && days[i].count) { streak++; i-- }
const total = sum(days.map(d => d.count))
const busiest = Math.max(0, ...days.map(d => d.count))

// ---------- drawing ----------
const themes = {
  dark: { bg: "#0d1117", border: "#30363d", text: "#c9d1d9", muted: "#8b949e", link: "#58a6ff", track: "#21262d", tile: "#f0f6fc", levels: ["#1b222b", "#0e4429", "#006d32", "#26a641", "#39d353"] },
  light: { bg: "#ffffff", border: "#d0d7de", text: "#1f2328", muted: "#59636e", link: "#0969da", track: "#eaeef2", tile: "#f6f8fa", levels: ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"] },
}
const LANG = { Rust: "#dea584", TypeScript: "#3178c6", JavaScript: "#f1e05a", CSS: "#663399", HTML: "#e34c26", Python: "#3572A5", "Objective-C": "#438eff", Shell: "#89e051", Go: "#00ADD8", Swift: "#F05138", C: "#555555", "C++": "#f34b7d", Java: "#b07219", Kotlin: "#A97BFF", PHP: "#4F5D95", Vue: "#41b883", Svelte: "#ff3e00", Dockerfile: "#384d54" }
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
const plural = (n, word, many = word + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? word : many}`
const r1 = n => Math.round(n * 10) / 10
const shade = (hex, f) => "#" + [1, 3, 5].map(k => Math.round(parseInt(hex.slice(k, k + 2), 16) * f).toString(16).padStart(2, "0")).join("")
function wrap(text, max, lines) {
  const out = [""]
  for (const word of text.split(/\s+/)) {
    if ((out.at(-1) + " " + word).trim().length <= max) out[out.length - 1] = (out.at(-1) + " " + word).trim()
    else out.push(word)
  }
  if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/[\s,.:;]+$/, "") + "…" }
  return out
}
function age(iso) {
  const months = Math.floor((Date.now() - new Date(iso)) / (30.44 * DAY))
  return months < 1 ? "this month" : months < 12 ? `${plural(months, "month")} ago` : `${plural(Math.floor(months / 12), "year")} ago`
}

function render(t) {
  const W = 880, H = 580, L = 24, R = 456, CW = 400
  const text = (x, y, s, o = {}) => `<text x="${r1(x)}" y="${r1(y)}" font-size="${o.size ?? 13}" fill="${o.fill ?? t.text}"${o.bold ? ' font-weight="600"' : ""}${o.anchor ? ` text-anchor="${o.anchor}"` : ""}>${esc(s)}</text>`
  const title = (x, y, s) => text(x, y, s, { fill: t.link, size: 15, bold: true })
  const level = n => t.levels[!n ? 0 : Math.min(4, Math.ceil((n / busiest) * 4))]
  const out = []

  // Header
  out.push(`<clipPath id="a"><circle cx="${L + 24}" cy="48" r="24"/></clipPath><image x="${L}" y="24" width="48" height="48" href="${avatar}" clip-path="url(#a)"/>`)
  out.push(text(L + 62, 44, user.name || login, { size: 19, bold: true, fill: t.link }))
  if (user.bio) out.push(text(L + 62, 64, wrap(user.bio, 48, 1)[0], { fill: t.muted }))
  days.slice(-14).forEach((d, k) => out.push(`<rect x="${L + 204 + k * 14}" y="88" width="11" height="11" rx="2" fill="${level(d.count)}"/>`))
  out.push(text(L, 98, `Joined GitHub ${age(user.created_at)}`))
  out.push(text(L, 119, `${plural(total, "contribution")} in 12 months`), text(L + 204, 119, "Last 14 days", { fill: t.muted }))

  // Repositories
  const owned = key => sum(own.map(r => r[key]))
  out.push(title(L, 153, plural(user.public_repos, "public repository", "public repositories")))
  ;[[plural(owned("stargazers_count"), "star"), plural(owned("forks_count"), "fork"), plural(releases, "release")],
    [plural(user.followers, "follower"), plural(commits, "commit") + " (12 mo)", `${own.length} original, ${repos.filter(r => r.fork).length} forked`]]
    .forEach((row, y) => row.forEach((s, x) => out.push(text(L + x * 132, 176 + y * 21, s))))

  // Commits by hour
  out.push(title(L, 232, "Coding habits"), text(L + CW, 232, `Commits by hour, ${timezone.split("/").pop().replace(/_/g, " ")} time`, { anchor: "end", size: 12, fill: t.muted }))
  const bars = (values, x, base, step, width, height, label) => {
    const max = Math.max(1, ...values)
    values.forEach((v, k) => {
      const h = v ? Math.max(3, (v / max) * height) : 2, cx = x + k * step + step / 2
      out.push(`<rect x="${r1(cx - width / 2)}" y="${r1(base - h)}" width="${width}" height="${r1(h)}" rx="2" fill="${v ? t.levels[Math.max(2, Math.ceil((v / max) * 4))] : t.track}"/>`)
      if (v) out.push(text(cx, base - h - 4, v, { anchor: "middle", size: 10 }))
      out.push(text(cx, base + 13, label(k), { anchor: "middle", size: 10, fill: t.muted }))
    })
  }
  bars(commitHours, L, 318, CW / 24, 10, 54, k => String(k).padStart(2, "0"))

  // Commits by weekday + language bars
  out.push(text(L, 358, "Commits by day", { size: 12, fill: t.muted }), text(L + 204, 358, "Language share", { size: 12, fill: t.muted }))
  bars(commitDays, L, 440, 26, 12, 50, k => WEEK[k])
  topLanguages.slice(0, 4).forEach((l, k) => {
    const y = 382 + k * 20
    out.push(text(L + 204, y, l.name, { size: 12 }), `<rect x="${L + 280}" y="${y - 8}" width="84" height="7" rx="3.5" fill="${t.track}"/><rect x="${L + 280}" y="${y - 8}" width="${r1(Math.max(4, l.share * 84))}" height="7" rx="3.5" fill="${t.levels[3]}"/>`, text(L + CW, y, `${Math.round(l.share * 100)}%`, { size: 11, fill: t.muted, anchor: "end" }))
  })

  // Stack
  out.push(title(L, 488, "Tech stack"))
  config.stack.forEach((slug, k) => {
    const icon = icons[slug]
    if (!icon) throw new Error(`Missing icon "${slug}": run node scripts/icons.mjs`)
    out.push(`<g transform="translate(${L + (k % 12) * 33.4} ${502 + Math.floor(k / 12) * 33})"><title>${esc(icon.title)}</title><rect width="28" height="28" rx="6" fill="${t.tile}"/><path transform="translate(5 5) scale(.75)" fill="${icon.color}" d="${icon.path}"/></g>`)
  })

  // Isometric calendar: last 26 weeks
  out.push(title(R, 44, "Contributions calendar"))
  const weeks = []
  for (const d of days) {
    const dow = new Date(d.date + "T00:00:00Z").getUTCDay()
    if (!weeks.length || dow === 0) weeks.push([])
    weeks.at(-1).push({ ...d, dow })
  }
  const a = 11, b = 5.5, ox = R + 7 * a, oy = 84
  weeks.slice(-26).forEach((week, w) => week.forEach(d => {
    const h = d.count ? 4 + (d.count / busiest) * 42 : 2
    const x = ox + (w - d.dow) * a, y = oy + (w + d.dow) * b - h, c = level(d.count), s = 0.92
    const p = pts => pts.map(([px, py]) => `${r1(x + px * s)},${r1(y + py)}`).join(" ")
    out.push(`<polygon fill="${c}" points="${p([[0, 0], [a, b], [0, 2 * b], [-a, b]])}"/><polygon fill="${shade(c, 0.8)}" points="${p([[-a, b], [0, 2 * b], [0, 2 * b + h], [-a, b + h]])}"/><polygon fill="${shade(c, 0.62)}" points="${p([[a, b], [0, 2 * b], [0, 2 * b + h], [a, b + h]])}"/>`)
  }))
  ;[["Current streak", plural(streak, "day")], ["Best streak", plural(best, "day")], ["Busiest day", busiest], ["Daily average", (total / Math.max(1, days.length)).toFixed(2)]]
    .forEach(([k, v], n) => out.push(text(R + 264, 70 + n * 19, k, { size: 12, fill: t.muted }), text(R + CW, 70 + n * 19, v, { size: 12, bold: true, anchor: "end" })))

  // Languages
  out.push(title(R, 316, "Most used languages"), `<clipPath id="b"><rect x="${R}" y="328" width="${CW}" height="9" rx="4.5"/></clipPath><g clip-path="url(#b)"><rect x="${R}" y="328" width="${CW}" height="9" fill="${t.track}"/>`)
  let x = R
  for (const l of topLanguages) { out.push(`<rect x="${r1(x)}" y="328" width="${r1(l.share * CW)}" height="9" fill="${LANG[l.name] ?? t.muted}"/>`); x += l.share * CW }
  out.push("</g>")
  topLanguages.forEach((l, k) => {
    const lx = R + (k % 3) * 136, ly = 358 + Math.floor(k / 3) * 20
    out.push(`<circle cx="${lx + 5}" cy="${ly - 4}" r="5" fill="${LANG[l.name] ?? t.muted}"/>`, text(lx + 16, ly, `${l.name} ${(l.share * 100).toFixed(1)}%`, { size: 12 }))
  })

  // Featured projects
  out.push(title(R, 412, "Featured projects"))
  config.featured.map(n => own.find(r => r.name.toLowerCase() === n.toLowerCase())).filter(Boolean).slice(0, 2).forEach((r, k) => {
    const y = 424 + k * 70
    out.push(`<rect x="${R + .5}" y="${y + .5}" width="${CW - 1}" height="61" rx="6" fill="none" stroke="${t.border}"/>`)
    out.push(text(R + 12, y + 20, r.name, { bold: true, fill: t.link }), text(R + CW - 12, y + 20, `${r.language ?? ""}  ★ ${r.stargazers_count}`, { size: 12, fill: t.muted, anchor: "end" }))
    wrap(r.description || config.descriptions?.[r.name] || "", 66, 2).forEach((line, n) => out.push(text(R + 12, y + 37 + n * 15, line, { size: 11.5, fill: t.muted })))
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="GitHub metrics for ${esc(login)}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"><rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="10" fill="${t.bg}" stroke="${t.border}"/>${out.join("\n")}</svg>\n`
}

for (const [name, theme] of Object.entries(themes)) await writeFile(new URL(`assets/metrics-${name}.svg`, root), render(theme))
console.log({ total, streak, best, busiest, commits, releases, topLanguages })
