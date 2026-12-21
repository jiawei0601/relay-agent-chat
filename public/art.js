const shapes = {
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2Q3 12 12 22Q21 12 12 2',
  folder:'M3 7V5q0-2 2-2h5l3 3h6q2 0 2 2v10q0 2-2 2H5q-2 0-2-2zM3 10h18',
  plus:'M12 5v14M5 12h14', minus:'M5 12h14', close:'M6 6l12 12M6 18L18 6',
  search:'M20.5 20.5l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  hash:'M10 3L6 21M18 3l-4 18M4 9h17M3 15h17',
  chat:'M20.5 14a4 4 0 0 1-4 4H9l-6 3V7a4 4 0 0 1 4-4h9.5a4 4 0 0 1 4 4Z',
  panel:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M9 4v16',
  users:'M15 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 3.5a4 4 0 0 1 0 7.3M18 14a5 5 0 0 1 4 5v1',
  down:'M6 9l6 6 6-6', arrow:'M12 20V4m-7 7 7-7 7 7',
  download:'M12 3v12l-5-5m5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  copy:'M9 9h11v12H9zM15 5V3H3v12h2',
  edit:'M5 15 16 4q1.5-1.5 3 0l1 1q1.5 1.5 0 3L9 19l-6 2zM14 6l4 4',
  trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  more:'M5 12h.1m6.9 0h.1m6.9 0h.1',
  refresh:'M20 10a8 8 0 0 0-14-3L4 9m0-5v5h5M4 14a8 8 0 0 0 14 3l2-2m0 5v-5h-5',
  settings:'M9 4l1-2h4l1 2 2 1 2 .1 2.2 3.8L20 11v2l1.2 2.1-2.2 3.8-2 .1-2 1-1 2h-4l-1-2-2-1-2-.1-2.2-3.8L4 13v-2L2.8 8.9 5 5.1 7 5Z M15.3 12a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 1 1 6.6 0',
  monitor:'M4 4h16q2 0 2 2v10H2V6q0-2 2-2M12 16v4M8 20h8',
  bulb:'M9 18h6m-5 3h4M9 15C9 13 6 12 6 8a6 6 0 0 1 12 0c0 4-3 5-3 7Z',
  steps:'M9 3h6v5H9zM12 8v5m-7 3v-3h14v3M2 16h6v5H2zM16 16h6v5h-6Z',
  check:'M4 12l5 5L20 6', review:'M12 2l8 3v6q0 7-8 11-8-4-8-11V5Z M8.5 11.5l2.5 2.4 4.5-5',
  relay:'M3 7h17l-4-4m4 4-4 4M21 17H4l4-4m-4 4 4 4',
  split:'M5 20V5m-3 3 3-3 3 3M18 20V5m-3 3 3-3 3 3',
  at:'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0m0-4v6q0 4 4 1c4-5-1-12-8-12A9 9 0 1 0 16 20',
  clip:'M20 11 11 20A6 6 0 0 1 3 12L13 2a4 4 0 0 1 6 6L9 18a2 2 0 0 1-3-3l9-9',
  stop:'M6 6h12v12H6z', terminal:'M4 6l6 6-6 6M12 18h8',
  cube:'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10'
}
export function icon(name, size=18) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${name==='stop'?'currentColor':'none'}" stroke="currentColor" stroke-width="${name==='more'?3.4:1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${shapes[name]}"/></svg>`
}

let next = 0
const colors = [
  ['#c7bcff','#8c77ff','#6143d9','#f0ecff'],
  ['#92e6e4','#39bfbc','#17908c','#dcf7f4'],
  ['#ffdb96','#ffab55','#f58039','#fff1dd'],
  ['#a6d9ff','#68a6fd','#3666d7','#e3f1ff'],
  ['#ffb9df','#fc80ae','#d35399','#ffebf5'],
  ['#cbed8f','#91c95d','#609c37','#eef9d9']
]
function bot(n) {
  const [light, mid, low] = colors[n]
  const key = 'p' + next++
  const fill = 'url(#'+key+')'
  const face = n%3 === 2
    ? '<path d="M35 58q4-9 8 0m14 0q4-9 8 0" stroke="#fff" fill="none" stroke-linecap="round" stroke-width="4"/>'
    : '<rect x="36" y="48" width="6.8" height="13" rx="3.4" fill="white"/><rect x="57" y="48" width="6.8" height="13" rx="3.4" fill="white"/>'
  return `<defs>
    <linearGradient id="${key}" x1=".28" y1="0" x2=".72" y2="1"><stop stop-color="${light}"/><stop offset=".55" stop-color="${mid}"/><stop offset="1" stop-color="${low}"/></linearGradient>
    <linearGradient id="${key}d" x1="0" y1="0" x2=".3" y2="1"><stop stop-color="#3b3b67"/><stop offset="1" stop-color="#181932"/></linearGradient>
    </defs>
    <path d="M50 28V14" stroke="${low}" stroke-width="4"/>
    <circle cx="50" cy="11" r="6" fill="${fill}"/><circle cx="48" cy="9" r="2" fill="white" opacity=".65"/>
    <rect x="4" y="44" width="92" height="24" rx="9" fill="${fill}"/>
    <rect x="11" y="24" width="78" height="61" rx="25" fill="${fill}"/>
    <path d="M21 38Q26 28 40 28H58" stroke="white" fill="none" opacity=".48" stroke-width="3" stroke-linecap="round"/>
    <rect x="19" y="35" width="62" height="41" rx="18" fill="url(#${key}d)"/>
    <path d="M26 45Q29 39 39 39H59" stroke="white" stroke-width="1.4" stroke-linecap="round" fill="none" opacity=".2"/>
    ${face}
    <path d="M46 63q4 5 8 0" fill="none" stroke="white" stroke-linecap="round" stroke-width="2.5"/>
    <path d="M28 62h4m36 0h4" stroke="${light}" stroke-width="3" opacity=".95" stroke-linecap="round"/>`
}
export function avatar(n=0) {
  return `<svg aria-hidden="true" class="avatar" viewBox="-8 -7 116 116"><rect x="-8" y="-7" width="116" height="116" rx="34" fill="${colors[n][3]}"/><g transform="translate(0 4)">${bot(n)}</g></svg>`
}
export function hero() {
  return `<svg class="hero" aria-hidden="true" viewBox="0 0 364 187" fill="none">
    <defs>
      <radialGradient id="halo"><stop stop-color="#ad98ff" stop-opacity=".24"/><stop offset="1" stop-color="#bcaeff" stop-opacity="0"/></radialGradient>
      <radialGradient id="floor"><stop stop-color="#7660ca" stop-opacity=".21"/><stop offset="1" stop-color="#bfb4f0" stop-opacity="0"/></radialGradient>
    </defs>
    <ellipse cx="182" cy="104" rx="175" ry="83" fill="url(#halo)"/>
    <path d="M48 118C-3 42 279 8 306 85S120 179 59 140" stroke="#b5a6fc" opacity=".64" stroke-dasharray="3 6" stroke-linecap="round" stroke-width="1.4"/>
    <ellipse cx="182" cy="165" rx="100" ry="14" fill="url(#floor)"/>
    <ellipse cx="83" cy="155" rx="47" ry="8" fill="url(#floor)"/>
    <ellipse cx="278" cy="155" rx="47" ry="8" fill="url(#floor)"/>
    <g transform="translate(48 74) rotate(-12 42 45) scale(.83)">${bot(1)}</g>
    <g transform="translate(235 74) rotate(12 42 45) scale(.83)">${bot(2)}</g>
    <g transform="translate(119 44) scale(1.26)">${bot(0)}</g>
    <path d="M103 17h21a12 12 0 0 1 12 12v6q0 11-12 11v8l-10-8h-11a12 12 0 0 1-12-12v-5a12 12 0 0 1 12-12" fill="#e0dafe"/>
    <path d="M103 29h21m-21 6h13" stroke="#a28bf7" stroke-width="3" stroke-linecap="round"/>
    <path d="M228 9h24q16 0 16 16v5q0 16-16 16h-16l-13 10 1-10q-12-2-12-16v-5q0-16 16-16" fill="#8066ef"/>
    <path d="M228 28h.1m11.9 0h.1m11.9 0h.1" stroke="white" stroke-width="6" stroke-linecap="round"/>
    <path id="star" d="M62 32q1 10 10 11-9 1-10 11-1-10-10-11 9-1 10-11" fill="#ac98ff"/>
    <use href="#star" transform="translate(239 7) scale(.91)" fill="#ffb343"/>
    <use href="#star" transform="translate(95 -4) scale(.65)"/>
    <use href="#star" transform="translate(279 102) scale(.65)"/>
    <circle cx="31" cy="104" r="3.8" fill="#81d9cf"/><circle cx="329" cy="87" r="4" fill="#ffcc6e"/>
    <circle cx="199" cy="21" r="3" fill="#c2b1fe"/><circle cx="43" cy="139" r="2" fill="#b8a6fa"/>
  </svg>`
}
