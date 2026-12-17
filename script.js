const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];

// Grabs the key DOM elements and page flags up front so the rest of the script can use them easily.
const searchInput = $("#movie-search");
const searchStatus = $("#search-status");
const searchResults = $("#api-results");
// Patrick Isky: Local account login and guest access.
const authForm = $("#auth-form");
const authUsername = $("#auth-username");
const authPassword = $("#auth-password");
const passwordToggle = $("#password-toggle");
const authSubmit = $("#auth-submit");
const authModeToggle = $("#auth-mode-toggle");
const authStatus = $("#auth-status");
const guestEntryButton = $("#guest-entry");
const logoutButton = $("#logout-button");
const logoutIcon = $("#logout-icon");
const logoutLabel = $("#logout-label");
const accountName = $("#account-name");
const movieGenre = $("#movie-genre");
const movieRuntime = $("#movie-runtime");
const movieDescription = $("#movie-description");
const sidePanel = $(".recommendationPanel");
const movieCarousel = $(".movieCarousel");
const movieCarouselTrack = $("#movie-carousel-track");
const previousMovieButton = $(".previousButton");
const nextMovieButton = $(".nextButton");
const featuredMovie = $(".movieCard");
const recommendationCards = $$(".recommendationCard");
const homeCards = [featuredMovie, ...recommendationCards];
const watchlistCount = $("#watchlist-count");
const watchlistItems = $("#watchlist-items");
const watchlistStatus = $("#watchlist-status");
const ratingsItems = $("#ratings-items");
const ratingsStatus = $("#ratings-status");
const themeToggle = $("#theme-toggle");
const ratingsPage = document.body.classList.contains("ratingsPage");
const watchlistPage = document.body.classList.contains("watchlistPage");
const resultsPage = document.body.classList.contains("resultsPage");

// Holds app constants, storage keys, API settings, and the shared state variables.
const OMDB_API_KEY = "215a539d";
const WATCHLIST_KEY = "movie-watchlist";
const RATINGS_KEY = "movie-ratings";
const ACCOUNTS_KEY = "fresh-tomatoes-accounts";
const SESSION_KEY = "fresh-tomatoes-session";
const THEME_KEY = "fresh-tomatoes-theme";
const PASSWORD_ITERATIONS = 310000;
const DISCOVERY_TERMS = [
  "star", "love", "night", "world", "life", "man",
  "last", "dark", "war", "time", "black", "house"
];

let searchTimeout;
let homeLoadVersion = 0;
let carouselMovies = [];
let selectedCarouselIndex = 0;
let authMode = "login";
let activeAccount = null;
let guestMode = false;
let watchlist = [];
let ratings = {};
const movieDetailsById = {};

// Patrick Isky: Loads saved data from localStorage, using the fallback if needed.
function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

// Patrick Isky: Saves a value to localStorage and reports whether it worked.
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// Small helper checks and profile storage helpers keep watchlist and rating keys tidy per user.
function hasValue(value) {
  return Boolean(value && value !== "N/A");
}

function hasPoster(movie) {
  return hasValue(movie && movie.Poster);
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function cardTitle(card) {
  return $(".movieTitle, .recommendationTitle", card).textContent.trim();
}

function cardPoster(card) {
  const poster = $(".moviePoster, .recommendationPoster", card);
  return poster && !poster.hidden ? poster.src : "";
}

function isCurrentHomeLoad(loadVersion) {
  return !searchInput.value.trim() && loadVersion === homeLoadVersion;
}

function profileWatchlistKey(usernameKey) {
  return `${WATCHLIST_KEY}:${encodeURIComponent(usernameKey)}`;
}

function profileRatingsKey(usernameKey) {
  return `${RATINGS_KEY}:${encodeURIComponent(usernameKey)}`;
}

function saveProfileWatchlist() {
  if (activeAccount && !save(profileWatchlistKey(activeAccount.usernameKey), watchlist)) {
    watchlistStatus.textContent = "Could not save your watchlist in browser storage.";
  }
}

function saveProfileRatings() {
  if (activeAccount && !save(profileRatingsKey(activeAccount.usernameKey), ratings)) {
    ratingsStatus.textContent = "Could not save your ratings in browser storage.";
  }
}

// Handles PBKDF2 password hashing, sign-up/sign-in forms, guest mode, and signing out.
function getAccounts() {
  const accounts = load(ACCOUNTS_KEY, []);
  if (!Array.isArray(accounts)) return [];
  return accounts.filter((account) =>
    account &&
    typeof account.username === "string" &&
    typeof account.usernameKey === "string" &&
    typeof account.salt === "string" &&
    typeof account.passwordHash === "string");
}

function encodeBytes(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

async function hashPassword(password, salt) {
  if (!window.isSecureContext || !window.crypto || !window.crypto.subtle) {
    throw new Error("Secure password hashing is unavailable. Open this site over HTTPS or localhost.");
  }
  const key = await window.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const hash = await window.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: Uint8Array.from(atob(salt), (character) => character.charCodeAt(0)),
      iterations: PASSWORD_ITERATIONS,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return encodeBytes(new Uint8Array(hash));
}

function hashesMatch(first, second) {
  if (first.length !== second.length) return false;
  let difference = 0;
  for (let index = 0; index < first.length; index++) {
    difference |= first.charCodeAt(index) ^ second.charCodeAt(index);
  }
  return difference === 0;
}

function setPasswordVisibility(visible) {
  authPassword.type = visible ? "text" : "password";
  passwordToggle.textContent = visible ? "Hide" : "Show";
  passwordToggle.setAttribute("aria-label", visible ? "Hide password" : "Show password");
  passwordToggle.setAttribute("aria-pressed", String(visible));
}

function setAuthMode(mode) {
  authMode = mode;
  const creatingAccount = mode === "register";
  authSubmit.textContent = creatingAccount ? "Create account" : "Sign in";
  authModeToggle.textContent = creatingAccount ? "Sign in instead" : "Create account";
  authPassword.autocomplete = creatingAccount ? "new-password" : "current-password";
  setPasswordVisibility(false);
  authStatus.textContent = "";
}

passwordToggle?.addEventListener("click", () => {
  setPasswordVisibility(authPassword.type === "password");
});

function enterMovieApp(displayName) {
  accountName.textContent = displayName;
  logoutIcon.textContent = guestMode ? "↪" : "↗";
  logoutLabel.textContent = guestMode ? "Sign in" : "Sign out";
  $$(".movieInfo, .recommendationInfo").forEach((info) => {
    $$(".ratingControl, .ratingResult, .ratingClearButton", info)
      .forEach((element) => element.remove());
    addRatingControls(info);
  });
  renderWatchlist();
  document.body.classList.add("siteEntered");
  loadRandomHomeMovies();
}

function activateAccount(account) {
  activeAccount = account;
  guestMode = false;
  const savedWatchlist = load(profileWatchlistKey(account.usernameKey), []);
  const savedRatings = load(profileRatingsKey(account.usernameKey), {});
  watchlist = Array.isArray(savedWatchlist) ? savedWatchlist : [];
  ratings = isPlainObject(savedRatings) ? savedRatings : {};
  enterMovieApp(`Signed in as ${account.username}`);
}

function enterAsGuest() {
  activeAccount = null;
  guestMode = true;
  watchlist = [];
  ratings = {};
  enterMovieApp("Guest mode - changes are temporary");
}

guestEntryButton?.addEventListener("click", enterAsGuest);

authModeToggle?.addEventListener("click", () => {
  setAuthMode(authMode === "login" ? "register" : "login");
});

authForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  authSubmit.disabled = true;
  authStatus.textContent = "";

  const username = authUsername.value.trim();
  const usernameKey = username.toLowerCase();
  const password = authPassword.value;
  const accounts = getAccounts();

  try {
    if (authMode === "register") {
      if (username.length < 3 || username.length > 32) {
        throw new Error("Username must be between 3 and 32 characters.");
      }
      if (accounts.some((account) => account.usernameKey === usernameKey)) {
        throw new Error("That username already exists on this browser.");
      }

      const saltBytes = new Uint8Array(16);
      window.crypto.getRandomValues(saltBytes);
      const account = {
        username,
        usernameKey,
        salt: encodeBytes(saltBytes),
        passwordHash: "",
      };
      account.passwordHash = await hashPassword(password, account.salt);

      const isFirstAccount = accounts.length === 0;
      const legacyWatchlist = load(WATCHLIST_KEY, []);
      const legacyRatings = load(RATINGS_KEY, {});
      const initialWatchlist = isFirstAccount && Array.isArray(legacyWatchlist)
        ? legacyWatchlist
        : [];
      const initialRatings = isFirstAccount && isPlainObject(legacyRatings)
        ? legacyRatings
        : {};

      if (
        !save(profileWatchlistKey(usernameKey), initialWatchlist) ||
        !save(profileRatingsKey(usernameKey), initialRatings)
      ) {
        throw new Error("Could not save this account's movie data in browser storage.");
      }
      if (!save(ACCOUNTS_KEY, [...accounts, account])) {
        throw new Error("Could not save the account in browser storage.");
      }

      setAuthMode("login");
      authStatus.textContent = "Account created.";
      authPassword.value = "";
      if (!save(SESSION_KEY, usernameKey)) {
        throw new Error("Account created, but the signed-in session could not be saved.");
      }
      activateAccount(account);
      return;
    }

    const account = accounts.find((item) => item.usernameKey === usernameKey);
    if (!account) throw new Error("Invalid username or password.");
    const submittedHash = await hashPassword(password, account.salt);
    if (!hashesMatch(submittedHash, account.passwordHash)) {
      throw new Error("Invalid username or password.");
    }
    if (!save(SESSION_KEY, usernameKey)) {
      throw new Error("Could not save the signed-in session in browser storage.");
    }
    authPassword.value = "";
    activateAccount(account);
  } catch (error) {
    authStatus.textContent = error instanceof Error
      ? error.message
      : "Could not complete sign in. Please try again.";
  } finally {
    authSubmit.disabled = false;
  }
});

logoutButton.addEventListener("click", () => {
  const wasGuest = guestMode;
  if (!wasGuest) {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      searchStatus.textContent = "Could not sign out because browser storage is unavailable.";
      return;
    }
  }

  if (ratingsPage || watchlistPage || resultsPage) {
    window.location.href = "main.html";
    return;
  }
  activeAccount = null;
  guestMode = false;
  clearTimeout(searchTimeout);
  homeLoadVersion++;
  watchlist = [];
  ratings = {};
  searchInput.value = "";
  searchResults.replaceChildren();
  searchStatus.textContent = "";
  movieCarousel.hidden = false;
  featuredMovie.hidden = false;
  sidePanel.hidden = false;
  homeCards.forEach((card) => { card.hidden = false; });
  accountName.textContent = "";
  document.body.classList.remove("siteEntered");
  setAuthMode("login");
  authPassword.value = "";
  authStatus.textContent = wasGuest ? "Guest session ended." : "You have signed out.";
  renderWatchlist();
  authUsername.focus();
});

// Josean Carrasquillo: Light and dark mode behavior.
function applyTheme(theme) {
  const isLight = theme === "light";
  document.body.classList.toggle("light-mode", isLight);
  const label = $(".themeToggleLabel", themeToggle);
  const icon = $("span[aria-hidden='true']", themeToggle);
  label.textContent = isLight ? "Dark Mode" : "Light Mode";
  icon.textContent = isLight ? "☾" : "☀";
}

applyTheme(load(THEME_KEY, "dark"));

themeToggle.addEventListener("click", () => {
  const nextTheme = document.body.classList.contains("light-mode") ? "dark" : "light";
  applyTheme(nextTheme);
  save(THEME_KEY, nextTheme);
});

function getSavedRatingValue(id) {
  const entry = ratings[id];
  return typeof entry === "number" ? entry : entry?.rating || 0;
}

function getSavedRatingTitle(id) {
  const entry = ratings[id];
  const movieCard = $$("[data-movie-id]").find((card) => card.dataset.movieId === id);
  if (entry && typeof entry === "object" && entry.title) return entry.title;
  return movieCard ? cardTitle(movieCard) : id;
}

// Ibrahim Jamhour: Refreshes the watchlist, count, and movie buttons.
function renderWatchlist() {
  const count = watchlist.length;
  if (watchlistCount) watchlistCount.textContent = count;

  // Update movie-card buttons on the main page even though the watchlist
  // itself now lives on watchlist.html.
  $$(".movieCard, .recommendationCard").forEach((card) => {
    const button = $(".watchlistAddButton", card);
    if (!button) return;
    const saved = watchlist.some((movie) => movie.id === card.dataset.movieId);
    button.textContent = saved ? "Remove from Watchlist" : "Add to Watchlist";
    button.setAttribute("aria-pressed", String(saved));
  });

  if (!watchlistItems || !watchlistStatus) {
    renderRatings();
    return;
  }
  watchlistItems.replaceChildren();

  watchlistStatus.textContent = count
    ? `${count} movie${count === 1 ? "" : "s"} saved.`
    : "No movies saved yet.";

  watchlist.forEach((movie) => {
    const item = document.createElement("li");
    const poster = document.createElement("img");
    poster.className = "savedMoviePoster";
    poster.alt = `${movie.title} poster`;
    poster.src = movie.poster || "";
    poster.hidden = !movie.poster;

    const title = document.createElement("span");
    title.className = "savedMovieTitle";
    title.textContent = movie.title;

    const watched = document.createElement("button");
    watched.className = "watchlistRemoveButton";
    watched.type = "button";
    watched.dataset.toggleWatched = movie.id;
    watched.setAttribute("aria-pressed", String(Boolean(movie.watched)));
    watched.textContent = movie.watched ? "Watched" : "Mark watched";

    const remove = document.createElement("button");
    remove.className = "watchlistRemoveButton";
    remove.type = "button";
    remove.dataset.removeMovie = movie.id;
    remove.setAttribute("aria-label", `Remove ${movie.title} from watchlist`);
    remove.textContent = "Remove";

    item.append(poster, title, watched, remove);
    watchlistItems.append(item);
  });

  renderRatings();
}

// Draws the saved ratings list and backfills any missing posters from OMDb.
function renderRatings() {
  if (!ratingsItems) return;
  const ratedMovies = Object.entries(ratings);
  ratingsItems.replaceChildren();
  ratingsStatus.textContent = ratedMovies.length
    ? `${ratedMovies.length} movie${ratedMovies.length === 1 ? "" : "s"} rated.`
    : "You haven't rated any movies yet.";

  ratedMovies.forEach(([id]) => {
    const item = document.createElement("li");
    const entry = ratings[id];
    const poster = document.createElement("img");
    const title = document.createElement("span");
    const score = document.createElement("span");
    const ratingValue = getSavedRatingValue(id);
    const remove = document.createElement("button");

    poster.className = "savedMoviePoster";
    poster.alt = `${getSavedRatingTitle(id)} poster`;
    poster.src = entry && typeof entry === "object" ? entry.poster || "" : "";
    poster.hidden = !poster.src;
    title.className = "savedMovieTitle";
    title.textContent = getSavedRatingTitle(id);
    score.textContent = `${"★".repeat(ratingValue)} ${ratingValue}/5`;
    score.setAttribute("aria-label", `${ratingValue} out of 5 stars`);
    remove.className = "watchlistRemoveButton";
    remove.type = "button";
    remove.dataset.removeRating = id;
    remove.setAttribute("aria-label", `Remove rating for ${title.textContent}`);
    remove.textContent = "Remove";

    item.append(poster, title, score, remove);
    ratingsItems.append(item);
  });
}

async function loadMissingSavedPosters() {
  const missingMovies = [
    ...watchlist.filter((movie) => !movie.poster).map((movie) => ({ id: movie.id, type: "watchlist" })),
    ...Object.entries(ratings)
      .filter(([, entry]) => !entry || typeof entry !== "object" || !entry.poster)
      .map(([id]) => ({ id, type: "rating" })),
  ];

  for (const movie of missingMovies) {
    try {
      const data = await requestMovieData({ i: movie.id });
      if (data.Response !== "True" || !hasPoster(data)) continue;

      if (movie.type === "watchlist") {
        const savedMovie = watchlist.find((item) => item.id === movie.id);
        if (savedMovie) savedMovie.poster = data.Poster;
        saveProfileWatchlist();
        renderWatchlist();
      } else if (ratings[movie.id]) {
        if (typeof ratings[movie.id] !== "object") {
          ratings[movie.id] = { rating: ratings[movie.id] };
        }
        ratings[movie.id].poster = data.Poster;
        if (!ratings[movie.id].title) ratings[movie.id].title = data.Title;
        saveProfileRatings();
        renderRatings();
      }
    } catch {
      // Keep the saved movie visible even if its poster cannot be retrieved.
    }
  }
}

function refreshMovieRating(id) {
  const ratingValue = getSavedRatingValue(id);
  $$("[data-movie-id]")
    .filter((card) => card.dataset.movieId === id)
    .forEach((card) => {
      const info = $(".movieInfo, .recommendationInfo, .searchResultInfo", card);
      if (!info) return;
      const control = $(".ratingControl", info);
      const result = $(".ratingResult", info);
      const clearButton = $(".ratingClearButton", info);
      if (control && result && clearButton) {
        applyRatingState(ratingValue, control, result, clearButton);
      }
    });
}

// Ibrahim Jamhour: Handles watchlist actions and watched-state toggles.
document.addEventListener("click", (event) => {
  const removeRating = event.target.closest("[data-remove-rating]");
  const remove = event.target.closest("[data-remove-movie]");
  const toggleWatched = event.target.closest("[data-toggle-watched]");
  const add = event.target.closest(".watchlistAddButton");

  if (removeRating) {
    const id = removeRating.dataset.removeRating;
    delete ratings[id];
    refreshMovieRating(id);
    renderRatings();
    saveProfileRatings();
    return;
  }

  if (remove) {
    watchlist = watchlist.filter((movie) => movie.id !== remove.dataset.removeMovie);
  } else if (toggleWatched) {
    const movie = watchlist.find((item) => item.id === toggleWatched.dataset.toggleWatched);
    if (movie) movie.watched = !movie.watched;
  } else if (add) {
    const card = add.closest("[data-movie-id]");
    const id = card.dataset.movieId;
    if (watchlist.some((movie) => movie.id === id)) {
      watchlist = watchlist.filter((movie) => movie.id !== id);
    } else {
      watchlist.push({ id, title: cardTitle(card), poster: cardPoster(card) });
    }
  } else {
    return;
  }

  renderWatchlist();
  saveProfileWatchlist();
});

// Patrick Isky: Calls OMDb and reports HTTP errors.
async function requestMovieData(parameters) {
  const url = new URL("https://www.omdbapi.com/");
  url.search = new URLSearchParams({
    apikey: OMDB_API_KEY,
    type: "movie",
    ...parameters,
  }).toString();

  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed (${response.status}).`);
  return response.json();
}

// Patrick Isky: Searches OMDb for movies matching a term.
function requestMovieSearch(term) {
  return requestMovieData({ s: term });
}

// Fetches and fills in extra movie details like genre, runtime, and plot for cards.
function setMovieDetails(movie, loading = false) {
  movieGenre.textContent = hasValue(movie && movie.Genre)
    ? movie.Genre
    : loading ? "Loading..." : "Unavailable";
  movieRuntime.textContent = hasValue(movie && movie.Runtime)
    ? movie.Runtime
    : loading ? "Loading..." : "Unavailable";
  movieDescription.textContent = hasValue(movie && movie.Plot)
    ? movie.Plot
    : loading ? "Loading description..." : "Description unavailable.";
}

function renderGenreTags(container, genreString, loading = false) {
  container.replaceChildren();
  const genres = loading
    ? ["Loading genres..."]
    : hasValue(genreString)
      ? genreString.split(",").map((genre) => genre.trim()).filter(Boolean)
      : ["Genres unavailable"];

  genres.forEach((genre) => {
    const tag = document.createElement("li");
    tag.className = "genreTag";
    tag.textContent = genre;
    container.append(tag);
  });
}

function applyFeaturedFallback(genreTags, statusMessage = "") {
  if (genreTags) {
    renderGenreTags(genreTags);
  } else if (carouselMovies[selectedCarouselIndex]?.imdbID) {
    setMovieDetails();
    if (statusMessage) searchStatus.textContent = statusMessage;
  }
}

async function loadMovieDetails(movie, loadVersion, genreTags = null) {
  if (genreTags) {
    renderGenreTags(genreTags, "", true);
  } else if (carouselMovies[selectedCarouselIndex]?.imdbID === movie.imdbID) {
    setMovieDetails(null, true);
  }

  try {
    const data = await requestMovieData({ i: movie.imdbID, plot: "short" });
    if (!isCurrentHomeLoad(loadVersion)) return;

    if (data.Response !== "True") {
      movieDetailsById[movie.imdbID] = null;
      applyFeaturedFallback(genreTags, data.Error || "Could not load movie details.");
      return;
    }

    movieDetailsById[movie.imdbID] = data;
    if (genreTags) {
      renderGenreTags(genreTags, data.Genre);
    }
    if (carouselMovies[selectedCarouselIndex]?.imdbID === movie.imdbID) {
      setMovieDetails(data);
    }
  } catch {
    if (!isCurrentHomeLoad(loadVersion)) return;
    movieDetailsById[movie.imdbID] = null;
    applyFeaturedFallback(genreTags, "Could not load movie details.");
  }
}

// Patrick Isky: Returns matching movies or a search error.
async function findMovies(term) {
  const data = await requestMovieSearch(term);
  if (data.Response === "True") {
    return {
      movies: data.Search,
      total: Number(data.totalResults),
      error: "",
    };
  }

  const error = data.Error === "Too many results."
    ? "Too many matches. Add more letters to your search."
    : data.Error || "No movies found.";
  return { movies: [], total: 0, error };
}

// Patrick Isky: Builds the search result cards.
function showMovieResults(movies, query) {
  searchResults.replaceChildren();

  movies.forEach((movie) => {
    const card = document.createElement("article");
    card.className = "movieCard searchResultCard";
    card.dataset.movieId = movie.imdbID;

    if (hasPoster(movie)) {
      const poster = document.createElement("img");
      poster.className = "moviePoster";
      poster.src = movie.Poster;
      poster.alt = `${movie.Title} poster`;
      card.append(poster);
    } else {
      card.classList.add("withoutPoster");
    }

    const info = document.createElement("div");
    info.className = "searchResultInfo";

    const title = document.createElement("p");
    title.className = "movieTitle searchResultTitle";
    title.textContent = `${movie.Title} (${movie.Year})`;

    const genres = document.createElement("ul");
    genres.className = "genreList";
    genres.setAttribute("aria-label", `${movie.Title} genres`);
    renderGenreTags(genres, "", true);

    const runtime = document.createElement("p");
    runtime.className = "searchResultRuntime";
    runtime.textContent = "Duration: Loading...";

    const plot = document.createElement("p");
    plot.className = "searchResultPlot";
    plot.textContent = "Loading movie information...";

    const addButton = document.createElement("button");
    addButton.className = "watchlistAddButton";
    addButton.type = "button";
    addButton.textContent = "Add to Watchlist";

    info.append(title, genres, runtime, plot, addButton);
    card.append(info);
    searchResults.append(card);
    addRatingControls(info);
    loadSearchMovieDetails(movie, card, query);
  });

  renderWatchlist();
}

async function loadSearchMovieDetails(movie, card, query) {
  const genres = $(".genreList", card);
  const runtime = $(".searchResultRuntime", card);
  const plot = $(".searchResultPlot", card);

  try {
    const data = await requestMovieData({ i: movie.imdbID, plot: "short" });
    if (searchInput.value.trim() !== query || !card.isConnected) return;

    if (data.Response !== "True") {
      renderGenreTags(genres);
      runtime.textContent = "Duration unavailable";
      plot.textContent = "Movie information unavailable.";
      return;
    }

    renderGenreTags(genres, data.Genre);
    runtime.textContent = hasValue(data.Runtime)
      ? `Duration: ${data.Runtime}`
      : "Duration unavailable";
    plot.textContent = hasValue(data.Plot)
      ? data.Plot
      : "Movie information unavailable.";
  } catch {
    if (searchInput.value.trim() !== query || !card.isConnected) return;
    renderGenreTags(genres);
    runtime.textContent = "Duration unavailable";
    plot.textContent = "Movie information could not be loaded.";
  }
}

// Runs the featured poster carousel and lets you cycle through movies with clicks or arrow keys.
function shuffle(items) {
  const remaining = [...items];
  const shuffled = [];
  while (remaining.length) {
    const index = Math.floor(Math.random() * remaining.length);
    shuffled.push(remaining.splice(index, 1)[0]);
  }
  return shuffled;
}

function updateMovieCarouselButtons() {
  if (!previousMovieButton) return;
  const canNavigate = carouselMovies.length > 1;
  previousMovieButton.disabled = !canNavigate;
  nextMovieButton.disabled = !canNavigate;
}

function renderMovieCarousel(movies) {
  carouselMovies = movies.filter(hasPoster);
  selectedCarouselIndex = 0;
  if (carouselMovies.length) {
    selectCarouselMovie(0);
  } else {
    movieCarouselTrack.replaceChildren();
  }
  updateMovieCarouselButtons();
}

function renderCarouselPosters() {
  const posters = [-1, 0, 1].map((offset) => {
    const movieIndex = (selectedCarouselIndex + offset + carouselMovies.length) % carouselMovies.length;
    const movie = carouselMovies[movieIndex];
    const poster = document.createElement("img");
    poster.className = `carouselPoster${offset === 0 ? " isSelected" : ""}`;
    poster.src = movie.Poster;
    poster.alt = `${movie.Title} (${movie.Year}) poster`;
    poster.dataset.movieId = movie.imdbID;
    poster.setAttribute("aria-current", offset === 0 ? "true" : "false");
    poster.loading = "lazy";
    return poster;
  });

  movieCarouselTrack.replaceChildren(...posters);
}

function selectCarouselMovie(index) {
  if (!carouselMovies.length) return;
  selectedCarouselIndex = (index + carouselMovies.length) % carouselMovies.length;
  const movie = carouselMovies[selectedCarouselIndex];
  renderCarouselPosters();
  setHomeMovie(featuredMovie, movie);
  const cachedDetails = movieDetailsById[movie.imdbID];
  if (cachedDetails !== undefined) {
    setMovieDetails(cachedDetails);
  } else {
    setMovieDetails(null, true);
    loadMovieDetails(movie, homeLoadVersion);
  }
}

previousMovieButton?.addEventListener("click", () => {
  selectCarouselMovie(selectedCarouselIndex - 1);
});
nextMovieButton?.addEventListener("click", () => {
  selectCarouselMovie(selectedCarouselIndex + 1);
});
movieCarouselTrack?.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    selectCarouselMovie(selectedCarouselIndex + (event.key === "ArrowRight" ? 1 : -1));
  }
});
window.addEventListener("resize", updateMovieCarouselButtons);

// Patrick Isky: Fills a movie card with fresh movie details.
function setHomeMovie(card, movie) {
  const poster = $(".moviePoster, .recommendationPoster", card);
  const title = $(".movieTitle, .recommendationTitle", card);
  const info = $(".movieInfo, .recommendationInfo", card);
  const imageAvailable = hasPoster(movie);

  card.hidden = false;
  card.dataset.movieId = movie.imdbID;
  title.textContent = `${movie.Title} (${movie.Year})`;
  if (poster) {
    poster.hidden = !imageAvailable;
    if (imageAvailable) poster.src = movie.Poster;
    poster.alt = `${movie.Title} poster`;
  }

  $$(".ratingControl, .ratingResult, .ratingClearButton", info).forEach((element) => element.remove());
  addRatingControls(info);
}

// Patrick Isky: Loads random home movies without overwriting newer results.
async function loadRandomHomeMovies() {
  const term = DISCOVERY_TERMS[Math.floor(Math.random() * DISCOVERY_TERMS.length)];
  const loadVersion = ++homeLoadVersion;

  try {
    const data = await requestMovieSearch(term);
    if (!isCurrentHomeLoad(loadVersion)) return;
    if (data.Response !== "True") {
      searchStatus.textContent = data.Error || "Could not load random movies.";
      return;
    }

    const movies = shuffle(data.Search).slice(0, homeCards.length);
    if (!movies.length) return;

    movies.forEach((movie, index) => {
      const card = homeCards[index];
      setHomeMovie(card, movie);
      loadMovieDetails(movie, loadVersion, index ? $(".genreList", card) : null);
    });
    homeCards.slice(movies.length).forEach((card) => { card.hidden = true; });

    renderWatchlist();
    await loadRandomCarouselMovies(movies, loadVersion);
  } catch {
    if (loadVersion === homeLoadVersion) {
      searchStatus.textContent = "Could not load random movies.";
    }
  }
}

async function loadRandomCarouselMovies(excludedMovies, loadVersion) {
  const excludedIds = excludedMovies.map((movie) => movie.imdbID);
  const availableMovies = [];
  const discoveryTerms = shuffle(DISCOVERY_TERMS);

  for (let attempt = 0; attempt < 2 && availableMovies.length < 7; attempt++) {
    const data = await requestMovieSearch(discoveryTerms[attempt]);
    if (!isCurrentHomeLoad(loadVersion)) return;
    if (data.Response !== "True") continue;

    data.Search.forEach((movie) => {
      const alreadyAdded = availableMovies.some((item) => item.imdbID === movie.imdbID);
      if (hasPoster(movie) && !excludedIds.includes(movie.imdbID) && !alreadyAdded) {
        availableMovies.push(movie);
      }
    });
  }

  if (!isCurrentHomeLoad(loadVersion)) return;
  if (!availableMovies.length) {
    searchStatus.textContent = "Could not load separate featured movies.";
    renderMovieCarousel([]);
    return;
  }

  renderMovieCarousel(shuffle(availableMovies).slice(0, 7));
}

// Patrick Isky: Runs a search on the dedicated results page.
async function runResultsSearch(term) {
  searchResults.replaceChildren();
  if (!term) {
    searchStatus.textContent = "Enter a movie title to search.";
    return;
  }

  searchStatus.textContent = "Searching movies...";
  try {
    const { movies, total, error } = await findMovies(term);
    if (searchInput.value.trim() !== term) return;
    if (!movies.length) {
      searchStatus.textContent = error;
      return;
    }

    showMovieResults(movies, term);
    searchStatus.textContent = total > movies.length
      ? `Showing ${movies.length} of ${total} matches. Add more of the title to narrow the results.`
      : `${movies.length} movie${movies.length === 1 ? "" : "s"} found.`;
  } catch {
    if (searchInput.value.trim() === term) {
      searchStatus.textContent = "Could not search movies. Please try again.";
    }
  }
}

if (resultsPage) {
  const initialQuery = new URLSearchParams(window.location.search).get("q") || "";
  searchInput.value = initialQuery;
  runResultsSearch(initialQuery);
}

// Josean Carrasquillo: Updates the stars to show a movie's rating.
function showRating(rating, element, preview = false) {
  $$("button", element).forEach((star, index) => {
    const value = index + 1;
    star.classList.toggle("isFilled", value <= rating);
    star.classList.toggle("isHovered", preview && value <= rating);
  });
}

function applyRatingState(ratingValue, ratingControl, result, clearButton) {
  ratingControl.dataset.rating = ratingValue;
  $$("button", ratingControl).forEach((button, index) => {
    button.setAttribute("aria-pressed", String(index + 1 <= ratingValue));
  });
  result.textContent = ratingValue ? `Your rating: ${ratingValue}/5` : "Not rated";
  clearButton.disabled = !ratingValue;
  showRating(ratingValue, ratingControl);
}

// Josean Carrasquillo: Adds the rating stars and clear button to a movie card.
function addRatingControls(movieInfo) {
  const card = movieInfo.closest("[data-movie-id]");
  const id = card.dataset.movieId;
  const savedRating = getSavedRatingValue(id);

  const rating = document.createElement("div");
  rating.className = "ratingControl";
  rating.setAttribute("role", "group");
  rating.setAttribute("aria-label", `Rate ${cardTitle(card)}`);
  rating.dataset.rating = savedRating;

  const result = document.createElement("p");
  result.className = "ratingResult";
  result.setAttribute("role", "status");

  const clear = document.createElement("button");
  clear.className = "ratingClearButton";
  clear.type = "button";
  clear.textContent = "Clear rating";

  for (let value = 1; value <= 5; value++) {
    const star = document.createElement("button");
    star.type = "button";
    star.dataset.value = value;
    star.setAttribute("aria-label", `Rate ${value} star${value === 1 ? "" : "s"}`);
    star.setAttribute("aria-pressed", String(value <= savedRating));
    star.textContent = "★";

    star.addEventListener("pointerenter", () => showRating(value, rating, true));
    star.addEventListener("focus", () => showRating(value, rating, true));
    star.addEventListener("click", () => {
      applyRatingState(value, rating, result, clear);
      ratings[id] = {
        title: cardTitle(card),
        rating: value,
        poster: cardPoster(card),
      };
      saveProfileRatings();
      renderRatings();
    });
    rating.append(star);
  }

  rating.addEventListener("pointerleave", () => {
    showRating(Number(rating.dataset.rating) || 0, rating);
  });
  rating.addEventListener("focusout", (event) => {
    if (!rating.contains(event.relatedTarget)) {
      showRating(Number(rating.dataset.rating) || 0, rating);
    }
  });

  clear.addEventListener("click", () => {
    delete ratings[id];
    applyRatingState(0, rating, result, clear);
    saveProfileRatings();
    renderRatings();
  });

  applyRatingState(savedRating, rating, result, clear);
  movieInfo.append(rating, result, clear);
}

// Checks for a saved session on page load and restores the user's data for whichever page they're on.
const savedUsernameKey = load(SESSION_KEY, null);
const savedAccount = getAccounts().find((account) => account.usernameKey === savedUsernameKey);

if (savedAccount && (ratingsPage || watchlistPage || resultsPage)) {
  activeAccount = savedAccount;
  const savedRatings = load(profileRatingsKey(savedAccount.usernameKey), {});
  const savedWatchlist = load(profileWatchlistKey(savedAccount.usernameKey), []);
  ratings = isPlainObject(savedRatings) ? savedRatings : {};
  watchlist = Array.isArray(savedWatchlist) ? savedWatchlist : [];
  accountName.textContent = `Signed in as ${savedAccount.username}`;

  if (ratingsPage) renderRatings();
  if (watchlistPage) renderWatchlist();
  if (resultsPage) renderWatchlist();
  loadMissingSavedPosters();
} else if (savedAccount) {
  activateAccount(savedAccount);
} else if (ratingsPage) {
  ratingsStatus.textContent = "Sign in on the movies page to see your ratings.";
} else if (watchlistPage) {
  watchlistStatus.textContent = "Sign in on the movies page to see your watchlist.";
} else if (resultsPage) {
  renderWatchlist();
}
const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];

const searchInput = $("#movie-search");
const movieSearchForm = $("#movie-search-form");
const searchStatus = $("#search-status");
const searchResults = $("#api-results");
/* Patrick Isky: Local account login and guest access. */
const authForm = $("#auth-form");
const authUsername = $("#auth-username");
const authPassword = $("#auth-password");
const passwordToggle = $("#password-toggle");
const authSubmit = $("#auth-submit");
const authModeToggle = $("#auth-mode-toggle");
const authStatus = $("#auth-status");
const guestEntryButton = $("#guest-entry");
const logoutButton = $("#logout-button");
const logoutIcon = $("#logout-icon");
const logoutLabel = $("#logout-label");
const accountName = $("#account-name");
const movieGenre = $("#movie-genre");
const movieRuntime = $("#movie-runtime");
const movieDescription = $("#movie-description");
const moviePanel = $(".moviePanel");
const sidePanel = $(".recommendationPanel");
const movieCarousel = $(".movieCarousel");
const movieCarouselTrack = $("#movie-carousel-track");
const previousMovieButton = $(".previousButton");
const nextMovieButton = $(".nextButton");
const featuredMovie = $(".movieCard");
const recommendationCards = $$(".recommendationCard");
const homeCards = [featuredMovie, ...recommendationCards];
const watchlistCount = $("#watchlist-count");
const watchlistItems = $("#watchlist-items");
const watchlistStatus = $("#watchlist-status");
const ratingsItems = $("#ratings-items");
const ratingsStatus = $("#ratings-status");
const themeToggle = $("#theme-toggle");
const ratingsPage = document.body.classList.contains("ratingsPage");
const watchlistPage = document.body.classList.contains("watchlistPage");

const OMDB_API_KEY = "215a539d";
const WATCHLIST_KEY = "movie-watchlist";
const RATINGS_KEY = "movie-ratings";
const ACCOUNTS_KEY = "fresh-tomatoes-accounts";
const SESSION_KEY = "fresh-tomatoes-session";
const THEME_KEY = "fresh-tomatoes-theme";
const GUEST_SESSION_KEY = "fresh-tomatoes-guest-session";
const GUEST_WATCHLIST_KEY = "fresh-tomatoes-guest-watchlist";
const GUEST_RATINGS_KEY = "fresh-tomatoes-guest-ratings";
const PASSWORD_ITERATIONS = 310000;
const DISCOVERY_TERMS = [
  "star", "love", "night", "world", "life", "man",
  "last", "dark", "war", "time", "black", "house"
];

let searchTimeout;
let homeLoadVersion = 0;
let reviewFormSequence = 0;
let carouselMovies = [];
let selectedCarouselIndex = 0;
let authMode = "login";
let activeAccount = null;
let guestMode = false;
let watchlist = [];
let ratings = {};
const watchlistDetailsRequested = new Set();
const ratingsDetailsRequested = new Set();
const movieDetailsById = {};

/* Patrick Isky: Loads saved data from localStorage, using the fallback if needed. */
function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

/* Patrick Isky: Saves a value to localStorage and reports whether it worked. */
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function showStorageError(message) {
  const status = watchlistStatus || ratingsStatus || searchStatus || authStatus;
  if (status) status.textContent = message;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function hasValue(value) {
  return Boolean(value && value !== "N/A");
}

function hasPoster(movie) {
  return hasValue(movie && movie.Poster);
}

function cardTitle(card) {
  return $(".movieTitle, .recommendationTitle", card).textContent.trim();
}

function isCurrentHomeLoad(loadVersion) {
  return !searchInput.value.trim() && loadVersion === homeLoadVersion;
}

function loadGuestData() {
  try {
    if (sessionStorage.getItem(GUEST_SESSION_KEY) !== "true") return null;
    const savedWatchlist = JSON.parse(sessionStorage.getItem(GUEST_WATCHLIST_KEY) || "[]");
    const savedRatings = JSON.parse(sessionStorage.getItem(GUEST_RATINGS_KEY) || "{}");
    return {
      watchlist: Array.isArray(savedWatchlist) ? savedWatchlist : [],
      ratings: isPlainObject(savedRatings) ? savedRatings : {},
    };
  } catch {
    showStorageError("Could not load temporary guest data from browser storage.");
    return { watchlist: [], ratings: {} };
  }
}

function saveGuestData() {
  try {
    sessionStorage.setItem(GUEST_SESSION_KEY, "true");
    sessionStorage.setItem(GUEST_WATCHLIST_KEY, JSON.stringify(watchlist));
    sessionStorage.setItem(GUEST_RATINGS_KEY, JSON.stringify(ratings));
    return true;
  } catch {
    showStorageError("Could not save temporary guest data in browser storage.");
    return false;
  }
}

function clearGuestData() {
  try {
    sessionStorage.removeItem(GUEST_SESSION_KEY);
    sessionStorage.removeItem(GUEST_WATCHLIST_KEY);
    sessionStorage.removeItem(GUEST_RATINGS_KEY);
  } catch {
    showStorageError("Could not clear temporary guest data from browser storage.");
  }
}

function profileWatchlistKey(usernameKey) {
  return `${WATCHLIST_KEY}:${encodeURIComponent(usernameKey)}`;
}

function profileRatingsKey(usernameKey) {
  return `${RATINGS_KEY}:${encodeURIComponent(usernameKey)}`;
}

function saveProfileWatchlist() {
  if (activeAccount && !save(profileWatchlistKey(activeAccount.usernameKey), watchlist)) {
    showStorageError("Could not save your watchlist in browser storage.");
  } else if (guestMode) {
    saveGuestData();
  }
}

function saveProfileRatings() {
  if (activeAccount) {
    if (save(profileRatingsKey(activeAccount.usernameKey), ratings)) return true;
    showStorageError("Could not save your ratings in browser storage.");
    return false;
  }
  if (guestMode) return saveGuestData();
  showStorageError("Could not save your ratings without an active account or guest session.");
  return false;
}

function getAccounts() {
  const accounts = load(ACCOUNTS_KEY, []);
  if (!Array.isArray(accounts)) return [];
  return accounts.filter((account) =>
    account &&
    typeof account.username === "string" &&
    typeof account.usernameKey === "string" &&
    typeof account.salt === "string" &&
    typeof account.passwordHash === "string");
}

function encodeBytes(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

async function hashPassword(password, salt) {
  if (!window.isSecureContext || !window.crypto || !window.crypto.subtle) {
    throw new Error("Secure password hashing is unavailable. Open this site over HTTPS or localhost.");
  }

  const key = await window.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const hash = await window.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: Uint8Array.from(atob(salt), (character) => character.charCodeAt(0)),
      iterations: PASSWORD_ITERATIONS,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return encodeBytes(new Uint8Array(hash));
}

function hashesMatch(first, second) {
  if (first.length !== second.length) return false;
  let difference = 0;
  for (let index = 0; index < first.length; index++) {
    difference |= first.charCodeAt(index) ^ second.charCodeAt(index);
  }
  return difference === 0;
}

function setPasswordVisibility(visible) {
  authPassword.type = visible ? "text" : "password";
  passwordToggle.textContent = visible ? "Hide" : "Show";
  passwordToggle.setAttribute("aria-label", visible ? "Hide password" : "Show password");
  passwordToggle.setAttribute("aria-pressed", String(visible));
}

function setAuthMode(mode) {
  authMode = mode;
  const creatingAccount = mode === "register";
  authSubmit.textContent = creatingAccount ? "Create account" : "Sign in";
  authModeToggle.textContent = creatingAccount ? "Sign in instead" : "Create account";
  authPassword.autocomplete = creatingAccount ? "new-password" : "current-password";
  setPasswordVisibility(false);
  authStatus.textContent = "";
}

passwordToggle?.addEventListener("click", () => {
  setPasswordVisibility(authPassword.type === "password");
});

function enterMovieApp(displayName) {
  accountName.textContent = displayName;
  logoutIcon.textContent = guestMode ? "\u21AA" : "\u2197";
  logoutLabel.textContent = guestMode ? "Sign in" : "Sign out";
  $$(".movieInfo, .recommendationInfo").forEach((info) => {
    $$(".ratingControl, .ratingResult, .ratingClearButton, .reviewToggleButton, .reviewForm, .reviewStatus", info)
      .forEach((element) => element.remove());
    addRatingControls(info);
  });
  renderWatchlist();
  document.body.classList.add("siteEntered");
  loadRandomHomeMovies();
}

function activateAccount(account) {
  activeAccount = account;
  guestMode = false;
  const savedWatchlist = load(profileWatchlistKey(account.usernameKey), []);
  const savedRatings = load(profileRatingsKey(account.usernameKey), {});
  watchlist = Array.isArray(savedWatchlist) ? savedWatchlist : [];
  ratings = isPlainObject(savedRatings) ? savedRatings : {};
  enterMovieApp(`Signed in as ${account.username}`);
}

function enterAsGuest() {
  activeAccount = null;
  guestMode = true;
  const guestData = loadGuestData();
  watchlist = guestData ? guestData.watchlist : [];
  ratings = guestData ? guestData.ratings : {};
  saveGuestData();
  enterMovieApp("Guest mode - changes are temporary");
}

guestEntryButton?.addEventListener("click", enterAsGuest);

authModeToggle?.addEventListener("click", () => {
  setAuthMode(authMode === "login" ? "register" : "login");
});

authForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  authSubmit.disabled = true;
  authStatus.textContent = "";

  const username = authUsername.value.trim();
  const usernameKey = username.toLowerCase();
  const password = authPassword.value;
  const accounts = getAccounts();

  try {
    if (authMode === "register") {
      if (username.length < 3 || username.length > 32) {
        throw new Error("Username must be between 3 and 32 characters.");
      }
      if (accounts.some((account) => account.usernameKey === usernameKey)) {
        throw new Error("That username already exists on this browser.");
      }

      const saltBytes = new Uint8Array(16);
      window.crypto.getRandomValues(saltBytes);
      const account = {
        username,
        usernameKey,
        salt: encodeBytes(saltBytes),
        passwordHash: "",
      };
      account.passwordHash = await hashPassword(password, account.salt);

      const isFirstAccount = accounts.length === 0;
      const legacyWatchlist = load(WATCHLIST_KEY, []);
      const legacyRatings = load(RATINGS_KEY, {});
      const initialWatchlist = isFirstAccount && Array.isArray(legacyWatchlist)
        ? legacyWatchlist
        : [];
      const initialRatings = isFirstAccount && isPlainObject(legacyRatings)
        ? legacyRatings
        : {};

      if (
        !save(profileWatchlistKey(usernameKey), initialWatchlist) ||
        !save(profileRatingsKey(usernameKey), initialRatings)
      ) {
        throw new Error("Could not save this account's movie data in browser storage.");
      }
      if (!save(ACCOUNTS_KEY, [...accounts, account])) {
        throw new Error("Could not save the account in browser storage.");
      }

      setAuthMode("login");
      authStatus.textContent = "Account created.";
      authPassword.value = "";
      if (!save(SESSION_KEY, usernameKey)) {
        throw new Error("Account created, but the signed-in session could not be saved.");
      }
      activateAccount(account);
      return;
    }

    const account = accounts.find((item) => item.usernameKey === usernameKey);
    if (!account) throw new Error("Invalid username or password.");
    const submittedHash = await hashPassword(password, account.salt);
    if (!hashesMatch(submittedHash, account.passwordHash)) {
      throw new Error("Invalid username or password.");
    }
    if (!save(SESSION_KEY, usernameKey)) {
      throw new Error("Could not save the signed-in session in browser storage.");
    }
    authPassword.value = "";
    activateAccount(account);
  } catch (error) {
    authStatus.textContent = error instanceof Error
      ? error.message
      : "Could not complete sign in. Please try again.";
  } finally {
    authSubmit.disabled = false;
  }
});

logoutButton.addEventListener("click", () => {
  const wasGuest = guestMode;
  if (wasGuest) {
    clearGuestData();
  } else {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      showStorageError("Could not sign out because browser storage is unavailable.");
      return;
    }
  }

  if (ratingsPage || watchlistPage) {
    window.location.href = "main.html";
    return;
  }

  activeAccount = null;
  guestMode = false;
  clearTimeout(searchTimeout);
  homeLoadVersion++;
  watchlist = [];
  ratings = {};
  searchInput.value = "";
  searchResults?.replaceChildren();
  searchStatus.textContent = "";
  movieCarousel.hidden = false;
  featuredMovie.hidden = false;
  sidePanel.hidden = false;
  homeCards.forEach((card) => { card.hidden = false; });
  accountName.textContent = "";
  document.body.classList.remove("siteEntered");
  setAuthMode("login");
  authPassword.value = "";
  authStatus.textContent = wasGuest ? "Guest session ended." : "You have signed out.";
  renderWatchlist();
  authUsername.focus();
});

/* Josean Carrasquillo: Light and dark mode behavior. */
function applyTheme(theme) {
  const isLight = theme === "light";
  document.body.classList.toggle("light-mode", isLight);
  const label = $(".themeToggleLabel", themeToggle);
  const icon = $("span[aria-hidden='true']", themeToggle);
  label.textContent = isLight ? "Dark Mode" : "Light Mode";
  icon.textContent = isLight ? "\u263E" : "\u2600";
}

applyTheme(load(THEME_KEY, "dark"));

themeToggle.addEventListener("click", () => {
  const nextTheme = document.body.classList.contains("light-mode") ? "dark" : "light";
  applyTheme(nextTheme);
  save(THEME_KEY, nextTheme);
});

function getRatingEntry(id) {
  return isPlainObject(ratings[id]) ? ratings[id] : null;
}

function getSavedRatingValue(id) {
  const entry = ratings[id];
  return typeof entry === "number" ? entry : entry?.rating || 0;
}

function getSavedRatingTitle(id) {
  const entry = getRatingEntry(id);
  if (entry && entry.title) return entry.title;
  const movieCard = $$("[data-movie-id]").find((card) => card.dataset.movieId === id);
  return movieCard ? cardTitle(movieCard) : id;
}

function getRatingField(id, field) {
  const entry = getRatingEntry(id);
  return entry && typeof entry[field] === "string" ? entry[field] : "";
}

function setPosterImage(img, title, posterUrl) {
  const available = hasPoster({ Poster: posterUrl });
  img.alt = `${title} poster`;
  img.hidden = !available;
  if (available) img.src = posterUrl;
}

/* Ibrahim Jamhour: Refreshes the watchlist, count, and movie buttons. */
function renderWatchlist() {
  const count = watchlist.length;
  if (watchlistCount) watchlistCount.textContent = count;

  if (watchlistStatus) {
    watchlistStatus.textContent = count
      ? `${count} movie${count === 1 ? "" : "s"} saved.`
      : "No movies saved yet.";
  }

  if (watchlistItems) {
    watchlistItems.replaceChildren();
    watchlist.forEach((movie) => {
      const item = document.createElement("li");
      item.dataset.watchlistMovieId = movie.id;
      const poster = document.createElement("img");
      const details = document.createElement("div");
      const title = document.createElement("h3");
      const state = document.createElement("p");
      const plot = document.createElement("p");
      const actions = document.createElement("div");
      const watched = document.createElement("button");
      const remove = document.createElement("button");

      poster.className = "watchlistedMoviePoster";
      setPosterImage(poster, movie.title, movie.poster);
      details.className = "watchlistedMovieDetails";
      title.className = "watchlistedMovieTitle";
      title.textContent = movie.title;
      state.className = "watchlistedMovieState";
      state.textContent = movie.watched ? "Watched" : "Not watched yet";
      plot.className = "watchlistedMovieDescription";
      plot.textContent = movie.plot || "Loading movie details...";
      actions.className = "watchlistedMovieActions";

      watched.className = "watchlistRemoveButton";
      watched.type = "button";
      watched.dataset.toggleWatched = movie.id;
      watched.setAttribute("aria-pressed", String(Boolean(movie.watched)));
      watched.textContent = movie.watched ? "Watched" : "Mark watched";

      remove.className = "watchlistRemoveButton";
      remove.type = "button";
      remove.dataset.removeMovie = movie.id;
      remove.setAttribute("aria-label", `Remove ${movie.title} from watchlist`);
      remove.textContent = "Remove";

      details.append(title, state, plot);
      actions.append(watched, remove);
      item.append(poster, details, actions);
      watchlistItems.append(item);
      loadWatchlistMovieDetails(movie.id);
    });
  }

  $$(".movieCard, .recommendationCard").forEach((card) => {
    const button = $(".watchlistAddButton", card);
    const saved = watchlist.some((movie) => movie.id === card.dataset.movieId);
    button.textContent = saved ? "Remove from Watchlist" : "Add to Watchlist";
    button.setAttribute("aria-pressed", String(saved));
  });

  renderRatings();
}

function updateWatchlistItem(id) {
  const item = $$("li", watchlistItems).find((watchlistedItem) =>
    watchlistedItem.dataset.watchlistMovieId === id);
  const movie = watchlist.find((watchlistedMovie) => watchlistedMovie.id === id);
  if (!item || !movie) return;

  $(".watchlistedMovieTitle", item).textContent = movie.title;
  setPosterImage($(".watchlistedMoviePoster", item), movie.title, movie.poster);
  $(".watchlistedMovieDescription", item).textContent = movie.plot || "Movie description unavailable.";
}

async function loadWatchlistMovieDetails(id) {
  if (!watchlistPage || (!activeAccount && !guestMode) || watchlistDetailsRequested.has(id)) return;
  const movie = watchlist.find((watchlistedMovie) => watchlistedMovie.id === id);
  if (!movie || (hasPoster({ Poster: movie.poster }) && hasValue(movie.plot))) return;
  watchlistDetailsRequested.add(id);

  try {
    const data = await requestMovieData({ i: id, plot: "short" });
    const savedMovie = watchlist.find((watchlistedMovie) => watchlistedMovie.id === id);
    if (!savedMovie) return;

    if (data.Response !== "True") {
      updateWatchlistItem(id);
      return;
    }

    savedMovie.title = hasValue(data.Title) ? data.Title : savedMovie.title;
    savedMovie.poster = hasPoster(data) ? data.Poster : savedMovie.poster || "";
    savedMovie.plot = hasValue(data.Plot) ? data.Plot : savedMovie.plot || "";
    saveProfileWatchlist();
    updateWatchlistItem(id);
  } catch {
    updateWatchlistItem(id);
  }
}

function renderRatings() {
  if (!ratingsItems) return;
  const ratedMovies = Object.entries(ratings);
  ratingsItems.replaceChildren();
  ratingsStatus.textContent = ratedMovies.length
    ? `${ratedMovies.length} movie${ratedMovies.length === 1 ? "" : "s"} rated or reviewed.`
    : "You haven't rated or reviewed any movies yet.";

  ratedMovies.forEach(([id]) => {
    const item = document.createElement("li");
    item.dataset.ratingMovieId = id;
    const poster = document.createElement("img");
    const details = document.createElement("div");
    const title = document.createElement("h3");
    const score = document.createElement("p");
    const plot = document.createElement("p");
    const review = document.createElement("p");
    const ratingValue = getSavedRatingValue(id);
    const reviewText = getRatingField(id, "review");
    const posterUrl = getRatingField(id, "poster");
    const movieTitle = getSavedRatingTitle(id);
    const remove = document.createElement("button");

    poster.className = "ratedMoviePoster";
    setPosterImage(poster, movieTitle, posterUrl);
    details.className = "ratedMovieDetails";
    title.className = "ratedMovieTitle";
    title.textContent = movieTitle;
    score.className = "ratedMovieScore";
    score.textContent = ratingValue
      ? `${"\u2605".repeat(ratingValue)} ${ratingValue}/5`
      : "Not rated";
    if (ratingValue) score.setAttribute("aria-label", `${ratingValue} out of 5 stars`);
    plot.className = "ratedMovieDescription";
    plot.textContent = getRatingField(id, "plot") || "Loading movie details...";
    review.className = "ratedMovieReview";
    review.hidden = !hasValue(reviewText);
    if (!review.hidden) {
      const label = document.createElement("strong");
      label.textContent = "Your review: ";
      review.append(label, document.createTextNode(reviewText));
    }
    remove.className = "watchlistRemoveButton";
    remove.type = "button";
    remove.dataset.removeRating = id;
    remove.setAttribute("aria-label", `Remove rating and review for ${movieTitle}`);
    remove.textContent = "Remove";

    details.append(title, score, plot, review);
    item.append(poster, details, remove);
    ratingsItems.append(item);
    loadRatedMovieDetails(id);
  });
}

function updateRatedMovieItem(id) {
  const item = $$("li", ratingsItems).find((ratedItem) => ratedItem.dataset.ratingMovieId === id);
  if (!item) return;

  const posterUrl = getRatingField(id, "poster");
  const movieTitle = getSavedRatingTitle(id);
  $(".ratedMovieTitle", item).textContent = movieTitle;
  setPosterImage($(".ratedMoviePoster", item), movieTitle, posterUrl);
  $(".ratedMovieDescription", item).textContent = getRatingField(id, "plot") || "Movie description unavailable.";
  $("[data-remove-rating]", item).setAttribute("aria-label", `Remove rating and review for ${movieTitle}`);
}

async function loadRatedMovieDetails(id) {
  if (!ratingsPage || (!activeAccount && !guestMode) || ratingsDetailsRequested.has(id)) return;
  if (hasPoster({ Poster: getRatingField(id, "poster") }) && hasValue(getRatingField(id, "plot"))) return;
  ratingsDetailsRequested.add(id);

  try {
    const data = await requestMovieData({ i: id, plot: "short" });
    if (!Object.prototype.hasOwnProperty.call(ratings, id)) return;
    if (data.Response !== "True") {
      updateRatedMovieItem(id);
      return;
    }

    const savedEntry = getRatingEntry(id) || {
      title: getSavedRatingTitle(id),
      rating: getSavedRatingValue(id),
    };
    ratings[id] = {
      ...savedEntry,
      title: hasValue(data.Title) ? data.Title : savedEntry.title,
      poster: hasPoster(data) ? data.Poster : savedEntry.poster || "",
      plot: hasValue(data.Plot) ? data.Plot : savedEntry.plot || "",
    };
    saveProfileRatings();
    updateRatedMovieItem(id);
  } catch {
    updateRatedMovieItem(id);
  }
}

function refreshMovieRating(id) {
  const ratingValue = getSavedRatingValue(id);
  $$("[data-movie-id]")
    .filter((card) => card.dataset.movieId === id)
    .forEach((card) => {
      const info = $(".movieInfo, .recommendationInfo, .searchResultInfo", card);
      if (!info) return;
      const control = $(".ratingControl", info);
      const result = $(".ratingResult", info);
      const clearButton = $(".ratingClearButton", info);
      if (control && result && clearButton) {
        applyRatingState(ratingValue, control, result, clearButton);
      }
    });
}

/* Ibrahim Jamhour: Handles watchlist actions and watched-state toggles. */
document.addEventListener("click", (event) => {
  const removeRating = event.target.closest("[data-remove-rating]");
  const remove = event.target.closest("[data-remove-movie]");
  const toggleWatched = event.target.closest("[data-toggle-watched]");
  const add = event.target.closest(".watchlistAddButton");

  if (removeRating) {
    const id = removeRating.dataset.removeRating;
    delete ratings[id];
    refreshMovieRating(id);
    renderRatings();
    saveProfileRatings();
    return;
  }

  if (remove) {
    watchlist = watchlist.filter((movie) => movie.id !== remove.dataset.removeMovie);
  } else if (toggleWatched) {
    const movie = watchlist.find((item) => item.id === toggleWatched.dataset.toggleWatched);
    if (movie) movie.watched = !movie.watched;
  } else if (add) {
    const card = add.closest("[data-movie-id]");
    const id = card.dataset.movieId;
    if (watchlist.some((movie) => movie.id === id)) {
      watchlist = watchlist.filter((movie) => movie.id !== id);
    } else {
      const movieDetails = movieDetailsById[id];
      const poster = $(".moviePoster, .recommendationPoster", card);
      watchlist.push({
        id,
        title: cardTitle(card),
        watched: false,
        poster: hasPoster(movieDetails)
          ? movieDetails.Poster
          : poster && !poster.hidden
            ? poster.src
            : "",
        plot: hasValue(movieDetails && movieDetails.Plot) ? movieDetails.Plot : "",
      });
    }
  } else {
    return;
  }

  renderWatchlist();
  saveProfileWatchlist();
});

/* Patrick Isky: Calls OMDb and reports HTTP errors. */
async function requestMovieData(parameters) {
  const url = new URL("https://www.omdbapi.com/");
  url.search = new URLSearchParams({
    apikey: OMDB_API_KEY,
    type: "movie",
    ...parameters,
  }).toString();

  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed (${response.status}).`);
  return response.json();
}

/* Patrick Isky: Searches OMDb for movies matching a term. */
function requestMovieSearch(term) {
  return requestMovieData({ s: term });
}

function setMovieDetails(movie, loading = false) {
  movieGenre.textContent = hasValue(movie && movie.Genre)
    ? movie.Genre
    : loading ? "Loading..." : "Unavailable";
  movieRuntime.textContent = hasValue(movie && movie.Runtime)
    ? movie.Runtime
    : loading ? "Loading..." : "Unavailable";
  movieDescription.textContent = hasValue(movie && movie.Plot)
    ? movie.Plot
    : loading ? "Loading description..." : "Description unavailable.";
}

function renderGenreTags(container, genreString, loading = false) {
  container.replaceChildren();
  const genres = loading
    ? ["Loading genres..."]
    : hasValue(genreString)
      ? genreString.split(",").map((genre) => genre.trim()).filter(Boolean)
      : ["Genres unavailable"];

  genres.forEach((genre) => {
    const tag = document.createElement("li");
    tag.className = "genreTag";
    tag.textContent = genre;
    container.append(tag);
  });
}

function applyFeaturedFallback(genreTags, statusMessage = "") {
  if (genreTags) {
    renderGenreTags(genreTags);
  } else if (carouselMovies[selectedCarouselIndex]?.imdbID) {
    setMovieDetails();
    if (statusMessage) searchStatus.textContent = statusMessage;
  }
}

async function loadMovieDetails(movie, loadVersion, genreTags = null) {
  if (genreTags) {
    renderGenreTags(genreTags, "", true);
  } else if (carouselMovies[selectedCarouselIndex]?.imdbID === movie.imdbID) {
    setMovieDetails(null, true);
  }

  try {
    const data = await requestMovieData({ i: movie.imdbID, plot: "short" });
    if (!isCurrentHomeLoad(loadVersion)) return;

    if (data.Response !== "True") {
      movieDetailsById[movie.imdbID] = null;
      applyFeaturedFallback(genreTags, data.Error || "Could not load movie details.");
      return;
    }

    movieDetailsById[movie.imdbID] = data;
    if (genreTags) {
      renderGenreTags(genreTags, data.Genre);
    }
    if (carouselMovies[selectedCarouselIndex]?.imdbID === movie.imdbID) {
      setMovieDetails(data);
    }
  } catch {
    if (!isCurrentHomeLoad(loadVersion)) return;
    movieDetailsById[movie.imdbID] = null;
    applyFeaturedFallback(genreTags, "Could not load movie details.");
  }
}

/* Patrick Isky: Returns matching movies or a search error. */
async function findMovies(term) {
  const data = await requestMovieSearch(term);
  if (data.Response === "True") {
    return {
      movies: data.Search,
      total: Number(data.totalResults),
      error: "",
    };
  }

  const error = data.Error === "Too many results."
    ? "Too many matches. Add more letters to your search."
    : data.Error || "No movies found.";
  return { movies: [], total: 0, error };
}

/* Patrick Isky: Builds the search result cards. */
function showMovieResults(movies, query) {
  searchResults.replaceChildren();

  movies.forEach((movie) => {
    const card = document.createElement("article");
    card.className = "movieCard searchResultCard";
    card.dataset.movieId = movie.imdbID;

    if (hasPoster(movie)) {
      const poster = document.createElement("img");
      poster.className = "moviePoster";
      poster.src = movie.Poster;
      poster.alt = `${movie.Title} poster`;
      card.append(poster);
    } else {
      card.classList.add("withoutPoster");
    }

    const info = document.createElement("div");
    info.className = "searchResultInfo";

    const title = document.createElement("p");
    title.className = "movieTitle searchResultTitle";
    title.textContent = `${movie.Title} (${movie.Year})`;

    const genres = document.createElement("ul");
    genres.className = "genreList";
    genres.setAttribute("aria-label", `${movie.Title} genres`);
    renderGenreTags(genres, "", true);

    const runtime = document.createElement("p");
    runtime.className = "searchResultRuntime";
    runtime.textContent = "Duration: Loading...";

    const plot = document.createElement("p");
    plot.className = "searchResultPlot";
    plot.textContent = "Loading movie information...";

    const addButton = document.createElement("button");
    addButton.className = "watchlistAddButton";
    addButton.type = "button";
    addButton.textContent = "Add to Watchlist";

    info.append(title, genres, runtime, plot, addButton);
    card.append(info);
    searchResults.append(card);
    addRatingControls(info);
    loadSearchMovieDetails(movie, card, query);
  });

  renderWatchlist();
}

async function loadSearchMovieDetails(movie, card, query) {
  const genres = $(".genreList", card);
  const runtime = $(".searchResultRuntime", card);
  const plot = $(".searchResultPlot", card);
  try {
    const data = await requestMovieData({ i: movie.imdbID, plot: "short" });
    if (searchInput.value.trim() !== query || !card.isConnected) return;

    if (data.Response !== "True") {
      movieDetailsById[movie.imdbID] = null;
      renderGenreTags(genres);
      runtime.textContent = "Duration unavailable";
      plot.textContent = "Movie information unavailable.";
      return;
    }

    movieDetailsById[movie.imdbID] = data;
    renderGenreTags(genres, data.Genre);
    runtime.textContent = hasValue(data.Runtime)
      ? `Duration: ${data.Runtime}`
      : "Duration unavailable";
    plot.textContent = hasValue(data.Plot)
      ? data.Plot
      : "Movie information unavailable.";
  } catch {
    if (searchInput.value.trim() !== query || !card.isConnected) return;
    movieDetailsById[movie.imdbID] = null;
    renderGenreTags(genres);
    runtime.textContent = "Duration unavailable";
    plot.textContent = "Movie information could not be loaded.";
  }
}

function shuffle(items) {
  const remaining = [...items];
  const shuffled = [];
  while (remaining.length) {
    const index = Math.floor(Math.random() * remaining.length);
    shuffled.push(remaining.splice(index, 1)[0]);
  }
  return shuffled;
}

function updateMovieCarouselButtons() {
  if (!previousMovieButton || !nextMovieButton) return;
  const canNavigate = carouselMovies.length > 1;
  previousMovieButton.disabled = !canNavigate;
  nextMovieButton.disabled = !canNavigate;
}

function renderCarouselPosters() {
  if (!movieCarouselTrack || !carouselMovies.length) return;
  const posters = [-1, 0, 1].map((offset) => {
    const movieIndex = (selectedCarouselIndex + offset + carouselMovies.length) % carouselMovies.length;
    const movie = carouselMovies[movieIndex];
    const poster = document.createElement("img");
    poster.className = `carouselPoster${offset === 0 ? " isSelected" : ""}`;
    poster.src = movie.Poster;
    poster.alt = `${movie.Title} (${movie.Year}) poster`;
    poster.dataset.movieId = movie.imdbID;
    poster.setAttribute("aria-current", offset === 0 ? "true" : "false");
    poster.loading = "lazy";
    return poster;
  });
  movieCarouselTrack.replaceChildren(...posters);
}

function renderMovieCarousel(movies) {
  carouselMovies = movies.filter(hasPoster);
  selectedCarouselIndex = 0;
  if (carouselMovies.length) {
    selectCarouselMovie(0);
  } else if (movieCarouselTrack) {
    movieCarouselTrack.replaceChildren();
  }
  updateMovieCarouselButtons();
}

function selectCarouselMovie(index) {
  if (!carouselMovies.length || !featuredMovie) return;
  selectedCarouselIndex = (index + carouselMovies.length) % carouselMovies.length;
  const movie = carouselMovies[selectedCarouselIndex];
  renderCarouselPosters();
  setHomeMovie(featuredMovie, movie);
  const cachedDetails = movieDetailsById[movie.imdbID];
  if (cachedDetails !== undefined) {
    setMovieDetails(cachedDetails);
  } else {
    setMovieDetails(null, true);
    loadMovieDetails(movie, homeLoadVersion);
  }
}

previousMovieButton?.addEventListener("click", () => {
  selectCarouselMovie(selectedCarouselIndex - 1);
});

nextMovieButton?.addEventListener("click", () => {
  selectCarouselMovie(selectedCarouselIndex + 1);
});

movieCarouselTrack?.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    selectCarouselMovie(selectedCarouselIndex + (event.key === "ArrowRight" ? 1 : -1));
  }
});

window.addEventListener("resize", updateMovieCarouselButtons);

function setHomeMovie(card, movie) {
  const poster = $(".moviePoster, .recommendationPoster", card);
  const title = $(".movieTitle, .recommendationTitle", card);
  const info = $(".movieInfo, .recommendationInfo", card);

  card.hidden = false;
  card.dataset.movieId = movie.imdbID;
  title.textContent = `${movie.Title} (${movie.Year})`;
  if (poster) {
    poster.hidden = !hasPoster(movie);
    if (hasPoster(movie)) poster.src = movie.Poster;
    poster.alt = `${movie.Title} poster`;
  }

  $$(".ratingControl, .ratingResult, .ratingClearButton, .reviewToggleButton, .reviewForm, .reviewStatus", info)
    .forEach((element) => element.remove());
  addRatingControls(info);
}

async function loadRandomCarouselMovies(excludedMovies, loadVersion) {
  const excludedIds = excludedMovies.map((movie) => movie.imdbID);
  const availableMovies = [];
  const discoveryTerms = shuffle(DISCOVERY_TERMS);

  for (let attempt = 0; attempt < 2 && availableMovies.length < 7; attempt++) {
    const data = await requestMovieSearch(discoveryTerms[attempt]);
    if (!isCurrentHomeLoad(loadVersion)) return;
    if (data.Response !== "True") continue;

    data.Search.forEach((movie) => {
      const alreadyAdded = availableMovies.some((item) => item.imdbID === movie.imdbID);
      if (hasPoster(movie) && !excludedIds.includes(movie.imdbID) && !alreadyAdded) {
        availableMovies.push(movie);
      }
    });
  }

  if (!isCurrentHomeLoad(loadVersion)) return;
  if (!availableMovies.length) {
    searchStatus.textContent = "Could not load separate featured movies.";
    renderMovieCarousel([]);
    return;
  }

  renderMovieCarousel(shuffle(availableMovies).slice(0, 7));
}

async function loadRandomHomeMovies() {
  if (!featuredMovie || !movieCarousel || !sidePanel) return;
  const term = DISCOVERY_TERMS[Math.floor(Math.random() * DISCOVERY_TERMS.length)];
  const loadVersion = ++homeLoadVersion;

  try {
    const data = await requestMovieSearch(term);
    if (!isCurrentHomeLoad(loadVersion)) return;
    if (data.Response !== "True") {
      searchStatus.textContent = data.Error || "Could not load random movies.";
      return;
    }

    const movies = shuffle(data.Search).slice(0, homeCards.length);
    if (!movies.length) return;

    movies.forEach((movie, index) => {
      const card = homeCards[index];
      setHomeMovie(card, movie);
      loadMovieDetails(movie, loadVersion, index ? $(".genreList", card) : null);
    });
    homeCards.slice(movies.length).forEach((card) => { card.hidden = true; });
    renderWatchlist();
    await loadRandomCarouselMovies(movies, loadVersion);
  } catch {
    if (loadVersion === homeLoadVersion) {
      searchStatus.textContent = "Could not load random movies.";
    }
  }
}

function showRating(ratingValue, element, preview = false) {
  $$("button", element).forEach((star, index) => {
    const value = index + 1;
    star.classList.toggle("isFilled", value <= ratingValue);
    star.classList.toggle("isHovered", preview && value <= ratingValue);
  });
}

function applyRatingState(ratingValue, ratingControl, result, clearButton) {
  ratingControl.dataset.rating = ratingValue;
  $$("button", ratingControl).forEach((button, index) => {
    button.setAttribute("aria-pressed", String(index + 1 <= ratingValue));
  });
  result.textContent = ratingValue ? `Your rating: ${ratingValue}/5` : "Not rated";
  clearButton.disabled = !ratingValue;
  showRating(ratingValue, ratingControl);
}

function addRatingControls(movieInfo) {
  const card = movieInfo.closest("[data-movie-id]");
  const id = card.dataset.movieId;
  const savedRating = getSavedRatingValue(id);
  const rating = document.createElement("div");
  rating.className = "ratingControl";
  rating.setAttribute("role", "group");
  rating.setAttribute("aria-label", `Rate ${cardTitle(card)}`);
  rating.dataset.rating = savedRating;

  const result = document.createElement("p");
  result.className = "ratingResult";
  result.setAttribute("role", "status");

  const clear = document.createElement("button");
  clear.className = "ratingClearButton";
  clear.type = "button";
  clear.textContent = "Clear rating";

  for (let value = 1; value <= 5; value++) {
    const star = document.createElement("button");
    star.type = "button";
    star.dataset.value = value;
    star.setAttribute("aria-label", `Rate ${value} star${value === 1 ? "" : "s"}`);
    star.setAttribute("aria-pressed", String(value <= savedRating));
    star.textContent = "\u2605";
    star.addEventListener("pointerenter", () => showRating(value, rating, true));
    star.addEventListener("focus", () => showRating(value, rating, true));
    star.addEventListener("click", () => {
      applyRatingState(value, rating, result, clear);
      const savedEntry = isPlainObject(ratings[id]) ? ratings[id] : {};
      const movieDetails = movieDetailsById[id];
      const moviePoster = $(".moviePoster, .recommendationPoster", card);
      ratings[id] = {
        ...savedEntry,
        title: cardTitle(card),
        rating: value,
        poster: hasPoster(movieDetails)
          ? movieDetails.Poster
          : moviePoster && !moviePoster.hidden
            ? moviePoster.src
            : savedEntry.poster || "",
        plot: hasValue(movieDetails && movieDetails.Plot)
          ? movieDetails.Plot
          : savedEntry.plot || "",
      };
      saveProfileRatings();
      renderRatings();
    });
    rating.append(star);
  }

  rating.addEventListener("pointerleave", () => {
    showRating(Number(rating.dataset.rating) || 0, rating);
  });
  rating.addEventListener("focusout", (event) => {
    if (!rating.contains(event.relatedTarget)) {
      showRating(Number(rating.dataset.rating) || 0, rating);
    }
  });

  clear.addEventListener("click", () => {
    const savedEntry = isPlainObject(ratings[id]) ? ratings[id] : {};
    if (hasValue(savedEntry.review)) {
      ratings[id] = { ...savedEntry, rating: 0 };
    } else {
      delete ratings[id];
    }
    applyRatingState(0, rating, result, clear);
    saveProfileRatings();
    renderRatings();
  });

  const savedReview = getRatingField(id, "review");
  const reviewTitle = cardTitle(card) || "this movie";
  const reviewToggle = document.createElement("button");
  reviewToggle.className = "reviewToggleButton";
  reviewToggle.type = "button";
  reviewToggle.hidden = id === "featuredMovie" || id.startsWith("recommendation-");
  reviewToggle.textContent = savedReview ? "Edit review" : "Write a review";
  reviewToggle.setAttribute("aria-expanded", "false");
  reviewToggle.setAttribute(
    "aria-label",
    `${savedReview ? "Edit" : "Write"} a review for ${reviewTitle}`,
  );

  const reviewForm = document.createElement("form");
  reviewForm.className = "reviewForm";
  reviewForm.id = `review-form-${++reviewFormSequence}`;
  reviewForm.hidden = true;
  reviewToggle.setAttribute("aria-controls", reviewForm.id);

  const reviewLabel = document.createElement("label");
  reviewLabel.textContent = `Your review of ${reviewTitle}`;
  const reviewInput = document.createElement("textarea");
  reviewInput.className = "reviewInput";
  reviewInput.id = `${reviewForm.id}-input`;
  reviewInput.value = savedReview;
  reviewInput.placeholder = "Share your thoughts about this movie...";
  reviewLabel.append(reviewInput);

  const reviewActions = document.createElement("div");
  reviewActions.className = "reviewActions";
  const saveReview = document.createElement("button");
  saveReview.className = "reviewFormButton reviewSaveButton";
  saveReview.type = "submit";
  saveReview.textContent = "Save review";
  const deleteReview = document.createElement("button");
  deleteReview.className = "reviewFormButton";
  deleteReview.type = "button";
  deleteReview.textContent = "Delete review";
  deleteReview.hidden = !savedReview;
  const cancelReview = document.createElement("button");
  cancelReview.className = "reviewFormButton";
  cancelReview.type = "button";
  cancelReview.textContent = "Cancel";
  const reviewStatus = document.createElement("p");
  reviewStatus.className = "reviewStatus";
  reviewStatus.setAttribute("role", "status");
  reviewActions.append(saveReview, deleteReview, cancelReview);
  reviewForm.append(reviewLabel, reviewActions);

  reviewToggle.addEventListener("click", () => {
    reviewForm.hidden = !reviewForm.hidden;
    reviewToggle.setAttribute("aria-expanded", String(!reviewForm.hidden));
    const hasReview = hasValue(getRatingField(id, "review"));
    if (reviewForm.hidden) {
      reviewToggle.textContent = hasReview ? "Edit review" : "Write a review";
      reviewToggle.setAttribute(
        "aria-label",
        `${hasReview ? "Edit" : "Write"} a review for ${reviewTitle}`,
      );
    } else {
      reviewToggle.textContent = "Close review editor";
      reviewToggle.setAttribute("aria-label", `Close review editor for ${reviewTitle}`);
    }
    if (!reviewForm.hidden) reviewInput.focus();
  });

  reviewForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const reviewText = reviewInput.value.trim();
    if (!reviewText) {
      reviewStatus.textContent = "Write a review before saving.";
      reviewInput.focus();
      return;
    }

    const previousEntry = ratings[id];
    const savedEntry = isPlainObject(previousEntry) ? previousEntry : {};
    const movieDetails = movieDetailsById[id];
    const moviePoster = $(".moviePoster, .recommendationPoster", card);
    ratings[id] = {
      ...savedEntry,
      title: cardTitle(card),
      rating: getSavedRatingValue(id),
      poster: hasPoster(movieDetails)
        ? movieDetails.Poster
        : moviePoster && !moviePoster.hidden
          ? moviePoster.src
          : savedEntry.poster || "",
      plot: hasValue(movieDetails && movieDetails.Plot)
        ? movieDetails.Plot
        : savedEntry.plot || "",
      review: reviewText,
    };

    if (!saveProfileRatings()) {
      if (previousEntry === undefined) delete ratings[id];
      else ratings[id] = previousEntry;
      reviewStatus.textContent = "Could not save your review. Please try again.";
      return;
    }

    reviewToggle.textContent = "Edit review";
    reviewToggle.setAttribute("aria-label", `Edit review for ${reviewTitle}`);
    reviewToggle.setAttribute("aria-expanded", "false");
    deleteReview.hidden = false;
    reviewForm.hidden = true;
    reviewStatus.textContent = "Review saved locally.";
    renderRatings();
  });

  cancelReview.addEventListener("click", () => {
    reviewForm.hidden = true;
    reviewToggle.setAttribute("aria-expanded", "false");
    reviewInput.value = getRatingField(id, "review");
    const hasReview = hasValue(getRatingField(id, "review"));
    reviewToggle.textContent = hasReview ? "Edit review" : "Write a review";
    reviewToggle.setAttribute(
      "aria-label",
      `${hasReview ? "Edit" : "Write"} a review for ${reviewTitle}`,
    );
    reviewStatus.textContent = "";
  });

  deleteReview.addEventListener("click", () => {
    const previousEntry = ratings[id];
    const savedEntry = isPlainObject(previousEntry) ? { ...previousEntry } : {};
    delete savedEntry.review;
    if (getSavedRatingValue(id)) ratings[id] = savedEntry;
    else delete ratings[id];

    if (!saveProfileRatings()) {
      if (previousEntry === undefined) delete ratings[id];
      else ratings[id] = previousEntry;
      reviewStatus.textContent = "Could not delete your review. Please try again.";
      return;
    }

    reviewToggle.textContent = "Write a review";
    reviewToggle.setAttribute("aria-label", `Write a review for ${reviewTitle}`);
    reviewToggle.setAttribute("aria-expanded", "false");
    deleteReview.hidden = true;
    reviewForm.hidden = true;
    reviewInput.value = "";
    reviewStatus.textContent = "Review deleted.";
    refreshMovieRating(id);
    renderRatings();
  });

  applyRatingState(savedRating, rating, result, clear);
  movieInfo.append(rating, result, clear, reviewToggle, reviewForm, reviewStatus);
}

async function runMovieSearch(term) {
  const query = term.trim();
  searchResults.replaceChildren();
  if (!query) {
    searchStatus.textContent = "Enter a movie title to search.";
    return;
  }

  searchStatus.textContent = "Searching movies...";
  try {
    const { movies, total, error } = await findMovies(query);
    if (searchInput.value.trim() !== query) return;
    if (!movies.length) {
      searchStatus.textContent = error;
      return;
    }

    showMovieResults(movies, query);
    searchStatus.textContent = total > movies.length
      ? `Showing ${movies.length} of ${total} matches. Add more of the title to narrow the results.`
      : `${movies.length} movie${movies.length === 1 ? "" : "s"} found.`;
  } catch {
    searchStatus.textContent = "Could not search movies. Please try again.";
  }
}

function showHomeContent() {
  moviePanel.hidden = false;
  movieCarousel.hidden = false;
  featuredMovie.hidden = false;
  sidePanel.hidden = false;
  searchResults.hidden = true;
  searchResults.replaceChildren();
  searchStatus.textContent = "";
  loadRandomHomeMovies();
}

movieSearchForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  if (!query) return;

  moviePanel.hidden = true;
  sidePanel.hidden = true;
  searchResults.hidden = false;
  runMovieSearch(query);
});

searchInput?.addEventListener("input", () => {
  if (!searchInput.value.trim()) showHomeContent();
});

function showSignedInPageState(displayName) {
  accountName.textContent = displayName;
  logoutIcon.textContent = guestMode ? "\u21AA" : "\u2197";
  logoutLabel.textContent = guestMode ? "Sign in" : "Sign out";
}

function initializePage() {
  const savedUsernameKey = load(SESSION_KEY, null);
  const savedAccount = getAccounts().find((account) => account.usernameKey === savedUsernameKey);
  const guestData = savedAccount ? null : loadGuestData();

  if (savedAccount) {
    activeAccount = savedAccount;
    const savedWatchlist = load(profileWatchlistKey(savedAccount.usernameKey), []);
    const savedRatings = load(profileRatingsKey(savedAccount.usernameKey), {});
    watchlist = Array.isArray(savedWatchlist) ? savedWatchlist : [];
    ratings = isPlainObject(savedRatings) ? savedRatings : {};

    if (ratingsPage || watchlistPage) {
      showSignedInPageState(`Signed in as ${savedAccount.username}`);
      if (ratingsPage) renderRatings();
      else renderWatchlist();
    } else {
      activateAccount(savedAccount);
    }
    return;
  }

  if (guestData) {
    guestMode = true;
    watchlist = guestData.watchlist;
    ratings = guestData.ratings;
    if (ratingsPage || watchlistPage) {
      showSignedInPageState("Guest mode - changes are temporary");
      if (ratingsPage) renderRatings();
      else renderWatchlist();
    } else {
      enterMovieApp("Guest mode - changes are temporary");
    }
    return;
  }

  if (ratingsPage) {
    ratingsStatus.textContent = "Sign in on the movies page to see your ratings.";
  } else if (watchlistPage) {
    watchlistStatus.textContent = "Sign in or continue as a guest on the movies page to see your watchlist.";
  }
}

initializePage();
