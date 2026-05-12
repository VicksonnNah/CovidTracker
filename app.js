const API_BASE = "https://disease.sh/v3/covid-19";
const DEFAULT_COUNTRY = "Singapore";
const CACHE_PREFIX = "covid-country-cache-v2";
const COUNTRY_LIST_CACHE_KEY = `${CACHE_PREFIX}:countries`;
const CACHE_TTL_MS = 10 * 60 * 1000;

let countries = [];
let selectedCountry = DEFAULT_COUNTRY;
let currentPayload = null;

const COUNTRY_ALIASES = new Map([
  ["united states", "USA"],
  ["united states of america", "USA"],
  ["us", "USA"],
  ["u.s.", "USA"],
  ["united kingdom", "UK"],
  ["great britain", "UK"],
  ["uae", "UAE"],
  ["united arab emirates", "UAE"],
]);

const els = {
  statusDot: document.getElementById("status-dot"),
  connectionStatus: document.getElementById("connection-status"),
  updatedAt: document.getElementById("updated-at"),
  refreshButton: document.getElementById("refresh-button"),
  countryForm: document.getElementById("country-form"),
  countrySearch: document.getElementById("country-search"),
  countryOptions: document.getElementById("country-options"),
  countryHelp: document.getElementById("country-help"),
  confirmedTotal: document.getElementById("confirmed-total"),
  deathTotal: document.getElementById("death-total"),
  recoveredTotal: document.getElementById("recovered-total"),
  caseRate: document.getElementById("case-rate"),
  countryName: document.getElementById("country-name"),
  countryFlag: document.getElementById("country-flag"),
  population: document.getElementById("population"),
  activeEstimate: document.getElementById("active-estimate"),
  fatalityRatio: document.getElementById("fatality-ratio"),
  testTotal: document.getElementById("test-total"),
  testContext: document.getElementById("test-context"),
  todayCases: document.getElementById("today-cases"),
  todayContext: document.getElementById("today-context"),
  trendSummary: document.getElementById("trend-summary"),
  deathSummary: document.getElementById("death-summary"),
  confirmedChart: document.getElementById("confirmed-chart"),
  deathsChart: document.getElementById("deaths-chart"),
  selectedCountry: document.getElementById("selected-country"),
};

function formatNumber(value) {
  return Number.isFinite(value) ? new Intl.NumberFormat("en-SG").format(value) : "--";
}

function safeNumber(value) {
  return value === null || value === undefined || value === "" ? NaN : Number(value);
}

function formatPercent(value) {
  return Number.isFinite(value) ? `${value.toFixed(2)}%` : "--";
}

function formatDateTime(value) {
  const date = typeof value === "number" ? new Date(value) : new Date(String(value));
  if (Number.isNaN(date.getTime())) return "Update time unavailable";
  return new Intl.DateTimeFormat("en-SG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Singapore",
  }).format(date);
}

function setStatus(kind, label, detail) {
  els.statusDot.classList.toggle("is-live", kind === "live");
  els.statusDot.classList.toggle("is-error", kind === "error");
  els.connectionStatus.textContent = label;
  els.updatedAt.textContent = detail;
}

async function fetchJson(path) {
  const response = await fetch(`${API_BASE}${path}`);
  if (!response.ok) {
    let detail = `API returned ${response.status}`;
    try {
      const body = await response.json();
      if (body?.message) detail = body.message;
    } catch {
      detail = response.statusText || detail;
    }
    throw new Error(detail);
  }
  return response.json();
}

function readCache(key) {
  try {
    const cached = JSON.parse(localStorage.getItem(key));
    if (!cached || Date.now() - cached.savedAt > CACHE_TTL_MS) return null;
    return cached.payload;
  } catch {
    return null;
  }
}

function saveCache(key, payload) {
  localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), payload }));
}

function countryCacheKey(country) {
  return `${CACHE_PREFIX}:country:${country.toLowerCase()}`;
}

async function loadCountries() {
  const cached = readCache(COUNTRY_LIST_CACHE_KEY);
  if (cached) {
    countries = cached;
    renderCountryOptions(countries);
    return;
  }

  const data = await fetchJson("/countries?sort=country&allowNull=true");
  countries = data
    .map((item) => ({
      name: item.country,
      iso2: item.countryInfo?.iso2 || "",
      iso3: item.countryInfo?.iso3 || "",
      flag: item.countryInfo?.flag || "",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  saveCache(COUNTRY_LIST_CACHE_KEY, countries);
  renderCountryOptions(countries);
}

function renderCountryOptions(items) {
  els.countryOptions.innerHTML = items
    .map((country) => `<option value="${escapeHtml(country.name)}"></option>`)
    .join("");
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveCountry(input) {
  const query = input.trim().toLowerCase();
  if (!query) return selectedCountry;
  if (COUNTRY_ALIASES.has(query)) return COUNTRY_ALIASES.get(query);
  const exact = countries.find((country) => country.name.toLowerCase() === query);
  if (exact) return exact.name;
  const codeMatch = countries.find((country) => country.iso2.toLowerCase() === query || country.iso3.toLowerCase() === query);
  if (codeMatch) return codeMatch.name;
  const partial = countries.find((country) => country.name.toLowerCase().includes(query));
  return partial?.name || input.trim();
}

async function loadData(country = selectedCountry, force = false) {
  const targetCountry = country || DEFAULT_COUNTRY;
  const cacheKey = countryCacheKey(targetCountry);
  if (!force) {
    const cached = readCache(cacheKey);
    if (cached) {
      render(cached, true);
      return;
    }
  }

  setStatus("loading", "Loading data", `Contacting API for ${targetCountry}...`);
  els.refreshButton.disabled = true;
  els.countrySearch.disabled = true;

  try {
    const [summary, history] = await Promise.all([
      fetchJson(`/countries/${encodeURIComponent(targetCountry)}?strict=false&allowNull=true`),
      fetchJson(`/historical/${encodeURIComponent(targetCountry)}?lastdays=30`),
    ]);
    const payload = { summary, history };
    selectedCountry = summary.country || targetCountry;
    saveCache(countryCacheKey(selectedCountry), payload);
    render(payload, false);
  } catch (error) {
    const cached = readCache(cacheKey);
    if (cached) {
      render(cached, true);
      setStatus("error", "Using cached data", "Live API unavailable");
      return;
    }
    setStatus("error", "API unavailable", error.message);
    renderEmpty(error.message, targetCountry);
  } finally {
    els.refreshButton.disabled = false;
    els.countrySearch.disabled = false;
  }
}

function latestSeriesPoints(historyData, field) {
  const dates = historyData?.timeline?.[field] || {};
  return Object.entries(dates)
    .map(([date, value]) => ({ date, value: Number(value) }))
    .filter((point) => Number.isFinite(point.value))
    .sort((a, b) => new Date(a.date) - new Date(b.date));
}

function dailyDifference(points) {
  if (points.length < 2) return null;
  return points[points.length - 1].value - points[points.length - 2].value;
}

function render(payload, fromCache) {
  currentPayload = payload;
  const info = payload.summary || {};
  const confirmed = safeNumber(info.cases);
  const deaths = safeNumber(info.deaths);
  const recovered = safeNumber(info.recovered);
  const population = safeNumber(info.population);
  const active = safeNumber(info.active);
  const fatalityRatio = confirmed ? (deaths / confirmed) * 100 : NaN;

  selectedCountry = info.country || selectedCountry;
  els.countrySearch.value = selectedCountry;
  els.selectedCountry.textContent = selectedCountry;
  els.countryName.textContent = selectedCountry;
  els.countryFlag.src = info.countryInfo?.flag || "";
  els.countryFlag.alt = info.countryInfo?.flag ? `${selectedCountry} flag` : "";
  els.countryFlag.hidden = !info.countryInfo?.flag;

  els.confirmedTotal.textContent = formatNumber(confirmed);
  els.deathTotal.textContent = formatNumber(deaths);
  els.recoveredTotal.textContent = formatNumber(recovered);
  els.caseRate.textContent = `${formatNumber(safeNumber(info.casesPerOneMillion))} per million`;
  els.population.textContent = formatNumber(population);
  els.activeEstimate.textContent = formatNumber(active);
  els.fatalityRatio.textContent = formatPercent(fatalityRatio);
  els.testTotal.textContent = formatNumber(safeNumber(info.tests));
  els.testContext.textContent = `${formatNumber(safeNumber(info.testsPerOneMillion))} tests per million`;
  els.todayCases.textContent = formatNumber(safeNumber(info.todayCases));
  els.todayContext.textContent = `${formatNumber(safeNumber(info.todayDeaths))} deaths and ${formatNumber(safeNumber(info.todayRecovered))} recoveries today`;

  const confirmedPoints = latestSeriesPoints(payload.history, "cases");
  const deathPoints = latestSeriesPoints(payload.history, "deaths");
  drawLineChart(els.confirmedChart, confirmedPoints, {
    stroke: "#0f8b6f",
    fill: "rgba(15, 139, 111, 0.14)",
  });
  drawLineChart(els.deathsChart, deathPoints, {
    stroke: "#c83f3f",
    fill: "rgba(200, 63, 63, 0.14)",
  });

  const latestConfirmedDelta = dailyDifference(confirmedPoints);
  const latestDeathDelta = dailyDifference(deathPoints);
  els.trendSummary.textContent = latestConfirmedDelta === null
    ? "Historical confirmed data is unavailable for this country."
    : `${formatNumber(Math.max(latestConfirmedDelta, 0))} newly reported confirmed cases in the latest daily change.`;
  els.deathSummary.textContent = latestDeathDelta === null
    ? "Historical deaths data is unavailable for this country."
    : `${formatNumber(Math.max(latestDeathDelta, 0))} newly reported deaths in the latest daily change.`;

  setStatus(fromCache ? "live" : "live", fromCache ? "Cached data" : "Live data loaded", formatDateTime(info.updated));
}

function renderEmpty(message, country) {
  selectedCountry = country || selectedCountry;
  els.countryName.textContent = selectedCountry;
  els.selectedCountry.textContent = selectedCountry;
  els.countryFlag.hidden = true;
  [
    els.confirmedTotal,
    els.deathTotal,
    els.recoveredTotal,
    els.caseRate,
    els.population,
    els.activeEstimate,
    els.fatalityRatio,
    els.testTotal,
    els.todayCases,
  ].forEach((el) => {
    el.textContent = "--";
  });
  els.testContext.textContent = "No testing data available.";
  els.todayContext.textContent = "No daily report available.";
  els.trendSummary.textContent = message;
  els.deathSummary.textContent = message;
  drawLineChart(els.confirmedChart, [], { stroke: "#0f8b6f", fill: "rgba(15, 139, 111, 0.14)" });
  drawLineChart(els.deathsChart, [], { stroke: "#c83f3f", fill: "rgba(200, 63, 63, 0.14)" });
}

function drawLineChart(canvas, points, theme) {
  const context = canvas.getContext("2d");
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.floor(rect.width * ratio));
  canvas.height = Math.max(1, Math.floor(rect.height * ratio));
  context.scale(ratio, ratio);

  const width = rect.width;
  const height = rect.height;
  const padding = { top: 18, right: 16, bottom: 34, left: 58 };
  context.clearRect(0, 0, width, height);
  context.font = "12px Inter, system-ui, sans-serif";
  context.lineWidth = 1;

  if (!points.length) {
    context.fillStyle = "#60706d";
    context.fillText("No chart data available", padding.left, height / 2);
    return;
  }

  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(max - min, 1);
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;

  context.strokeStyle = "#d9e2df";
  context.fillStyle = "#60706d";
  for (let i = 0; i <= 3; i += 1) {
    const y = padding.top + (innerHeight / 3) * i;
    const value = max - (range / 3) * i;
    context.beginPath();
    context.moveTo(padding.left, y);
    context.lineTo(width - padding.right, y);
    context.stroke();
    context.fillText(compactNumber(value), 8, y + 4);
  }

  const coords = points.map((point, index) => ({
    x: padding.left + (innerWidth * index) / Math.max(points.length - 1, 1),
    y: padding.top + innerHeight - ((point.value - min) / range) * innerHeight,
  }));

  context.beginPath();
  coords.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x, point.y);
    else context.lineTo(point.x, point.y);
  });
  context.lineTo(coords[coords.length - 1].x, height - padding.bottom);
  context.lineTo(coords[0].x, height - padding.bottom);
  context.closePath();
  context.fillStyle = theme.fill;
  context.fill();

  context.beginPath();
  coords.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x, point.y);
    else context.lineTo(point.x, point.y);
  });
  context.strokeStyle = theme.stroke;
  context.lineWidth = 3;
  context.stroke();

  const first = points[0];
  const last = points[points.length - 1];
  context.fillStyle = "#60706d";
  context.fillText(shortDate(first.date), padding.left, height - 10);
  const lastLabel = shortDate(last.date);
  const lastWidth = context.measureText(lastLabel).width;
  context.fillText(lastLabel, width - padding.right - lastWidth, height - 10);

  const finalPoint = coords[coords.length - 1];
  context.beginPath();
  context.arc(finalPoint.x, finalPoint.y, 4, 0, Math.PI * 2);
  context.fillStyle = theme.stroke;
  context.fill();
}

function compactNumber(value) {
  return new Intl.NumberFormat("en-SG", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function shortDate(value) {
  return new Intl.DateTimeFormat("en-SG", {
    day: "2-digit",
    month: "short",
  }).format(new Date(value));
}

els.countryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const country = resolveCountry(els.countrySearch.value);
  els.countryHelp.textContent = `Showing ${country}.`;
  loadData(country, false);
});

els.refreshButton.addEventListener("click", () => loadData(selectedCountry, true));
window.addEventListener("resize", () => {
  if (!currentPayload) return;
  drawLineChart(els.confirmedChart, latestSeriesPoints(currentPayload.history, "cases"), {
    stroke: "#0f8b6f",
    fill: "rgba(15, 139, 111, 0.14)",
  });
  drawLineChart(els.deathsChart, latestSeriesPoints(currentPayload.history, "deaths"), {
    stroke: "#c83f3f",
    fill: "rgba(200, 63, 63, 0.14)",
  });
});

async function start() {
  setStatus("loading", "Loading countries", "Preparing country search...");
  try {
    await loadCountries();
  } catch (error) {
    els.countryHelp.textContent = "Country list unavailable; enter a country name manually.";
  }
  els.countrySearch.value = DEFAULT_COUNTRY;
  loadData(DEFAULT_COUNTRY);
}

start();
