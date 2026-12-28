/** Общий вид страниц: шапка, подвал, сведения для поисковиков. Тексты приходят из папки языка. */

export const REPO = "https://github.com/ElPsy77/skala-slides";
export const AUTHOR = "https://github.com/ElPsy77";
export const INSTALLER = `${REPO}/releases/latest/download/Skala-Setup-x64.exe`;

/** Знак GitHub из набора Octicons, MIT. */
const MARK = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943"/></svg>';

export const github = (label, className = "github") => `<a class="${className}" href="${REPO}" title="${label}" aria-label="${label}">${MARK}</a>`;
export const button = (href, text, kind = "") => `<a class="button ${kind}" href="${href}">${text}</a>`;

/** Снимок программы; щелчок открывает его целиком. width и height нужны, чтобы страница не прыгала, пока он грузится.
 *  focus: какое место снимка показать на телефоне, где весь он слишком мелкий. */
export const shot = (name, alt, { width = 1600, height = 800, focus = "50% 0", className = "" } = {}) =>
  `<a class="shot ${className}" href="/images/${name}.webp" style="--focus: ${focus}"><img src="/images/${name}.webp" alt="${alt}" width="${width}" height="${height}" loading="lazy" decoding="async"></a>`;

/** Громкость «Песни рассвета» по ходу записи: столбики складываются в горную гряду. */
export const ridge = (peaks, className = "") => {
  const step = 10;
  const bars = peaks.map((p, i) => `<rect x="${i * step}" y="${(100 - p * 100).toFixed(1)}" width="7" height="${(p * 100 + 1).toFixed(1)}"/>`).join("");
  return `<svg class="${className}" viewBox="0 0 ${peaks.length * step - 3} 100" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`;
};

export function frame({ lang, url, path, title, description, body, words, site, others, head = "", look = "", hidden = false }) {
  const w = words.frame;
  const full = path ? `${title} | ${w.brand}` : title;
  const here = `${site}${url.slice(1)}`;
  const link = ([to, text]) => `<a href="${to}"${to === url ? ' aria-current="page"' : ""}>${text}</a>`;
  const switcher = others.length > 1 ? `<nav class="languages" aria-label="${w.language}">${others.map((o) => `<a href="${o.url}" hreflang="${o.lang}"${o.lang === lang ? ' aria-current="true"' : ""}>${o.words.frame.own}</a>`).join("")}</nav>` : "";
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${full}</title>
<meta name="description" content="${description}">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; media-src 'self'; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src https://api.github.com; manifest-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#1a1412">
${hidden ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${here}">`}
${others.length > 1 ? others.map((o) => `<link rel="alternate" hreflang="${o.lang}" href="${site}${o.url.slice(1)}">`).join("\n") : ""}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${w.brand}">
<meta property="og:locale" content="${w.locale}">
<meta property="og:title" content="${full}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${here}">
<meta property="og:image" content="${site}images/card.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${w.cardAlt}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.png" type="image/png" sizes="128x128">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/Montserrat-Bold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site.css">
<script src="/site.js" defer></script>
${head}
</head>
<body class="${look}">
<a class="skip" href="#main">${w.skip}</a>
<header class="top">
  <a class="brand" href="${url.startsWith(`/${lang}/`) ? `/${lang}/` : "/"}" aria-label="${w.brand}, ${w.home}"><img src="/images/wordmark-milk.svg" alt="" width="118" height="34"><span>${w.brand}</span></a>
  <button class="menu" type="button" aria-expanded="false" aria-controls="sections" hidden>${w.menu}</button>
  <nav id="sections" aria-label="${w.sections}">${w.nav.map(link).join("")}</nav>
  <span class="top-end">
    ${switcher}
    ${github(w.github)}
    ${button("/download/", w.download, "small")}
  </span>
</header>
<main id="main">
${body}
</main>
<footer class="bottom">
  <div class="wide">
    <div class="who">
      <p>${w.author} <a href="${AUTHOR}">ElPsy77</a></p>
      <p class="repo">${github(w.github)}<a href="${REPO}">${w.repo}</a></p>
    </div>
    <nav aria-label="${w.footer}">${w.foot.map(link).join("")}</nav>
    <p class="quiet">${w.quiet}</p>
  </div>
</footer>
</body>
</html>
`;
}

/** Заголовок внутренней страницы. */
export const banner = (title, lead, peaks) => `<div class="head"><div class="wide"><h1>${title}</h1><p class="lead">${lead}</p></div>${ridge(peaks, "ridge edge")}</div>`;
