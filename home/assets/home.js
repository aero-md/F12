// Accueil de f12.suns.red : textes fr/en, bascule de thème, liste des projets
// lue sur GET /api/projects (format dans CONTRACT.md, à la racine du dépôt).
//
// La langue est posée sur <html lang> par le script inline de index.html,
// avant le premier paint (fr si navigator.language commence par « fr »,
// anglais sinon). Ce fichier se contente de la relire.
//
// Stockage : une seule clé, `home.theme` (« light » | « dark »).

(() => {
  'use strict';

  const root = document.documentElement;
  const lang = root.lang === 'fr' ? 'fr' : 'en';

  // ---------- textes ----------

  const DICT = {
    en: {
      'meta.description': 'F12 — a directory of creations on suns.red: small apps, games and experiments.',
      sep: ': ',
      'head.kicker': 'Directory of creations',
      'head.entries': 'Entries',
      'head.api': 'API',
      'api.loading': 'Loading',
      'api.online': 'Online',
      'api.offline': 'Offline',
      'table.label': 'Projects',
      'col.ref': 'Ref',
      'col.project': 'Project',
      'col.description': 'Description',
      'col.date': 'Date',
      'state.loading.code': '(Loading)',
      'state.loading.text': 'Reading /api/projects…',
      'state.error.code': '(Error) {detail}',
      'state.error.text': 'The project list could not be loaded.',
      'state.empty.code': '(Empty)',
      'state.empty.text': 'No public project for now.',
      'state.retry': 'Retry',
      'detail.network': 'Network',
      'detail.timeout': 'Timeout',
      'detail.format': 'Format',
      'detail.http': 'HTTP {code}',
      'theme.label': 'Theme',
      'theme.light': 'Light',
      'theme.dark': 'Dark',
      'theme.toggle': '— toggle',
    },
    fr: {
      'meta.description': 'F12 — répertoire de créations sur suns.red : petites applis, jeux et expériences.',
      sep: ' : ',
      'head.kicker': 'Répertoire de créations',
      'head.entries': 'Entrées',
      'head.api': 'API',
      'api.loading': 'Interrogation',
      'api.online': 'En ligne',
      'api.offline': 'Hors ligne',
      'table.label': 'Projets',
      'col.ref': 'Réf',
      'col.project': 'Projet',
      'col.description': 'Description',
      'col.date': 'Date',
      'state.loading.code': '(Chargement)',
      'state.loading.text': 'Lecture de /api/projects…',
      'state.error.code': '(Erreur) {detail}',
      'state.error.text': 'Impossible de charger la liste des projets.',
      'state.empty.code': '(Vide)',
      'state.empty.text': 'Aucun projet public pour l’instant.',
      'state.retry': 'Réessayer',
      'detail.network': 'Réseau',
      'detail.timeout': 'Délai dépassé',
      'detail.format': 'Format',
      'detail.http': 'HTTP {code}',
      'theme.label': 'Thème',
      'theme.light': 'Clair',
      'theme.dark': 'Sombre',
      'theme.toggle': '— basculer',
    },
  };

  function t(key, vars) {
    const s = DICT[lang][key] ?? DICT.en[key] ?? key;
    return vars ? s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : s;
  }

  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-content]')) el.setAttribute('content', t(el.dataset.i18nContent));

  const $ = (id) => document.getElementById(id);

  // ---------- thème ----------

  const themeBtn = $('theme');
  const themeIcon = themeBtn.querySelector('.theme-icon');
  const themeLabel = $('theme-label');

  function paintTheme() {
    const dark = root.dataset.theme === 'dark';
    themeIcon.classList.toggle('is-dark', dark);
    themeLabel.textContent = t('theme.label') + t('sep') + t(dark ? 'theme.dark' : 'theme.light');
  }

  themeBtn.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'dark' ? '#0e1013' : '#eff0f1');
    try {
      localStorage.setItem('home.theme', next);
    } catch {
      /* stockage indisponible : le choix vaut pour la page */
    }
    paintTheme();
  });

  paintTheme();

  // ---------- projets ----------

  const SLUG = /^[a-z0-9][a-z0-9-]{0,31}$/;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const TIMEOUT_MS = 8000;

  const list = $('list');
  const state = $('state');
  const stateCode = $('state-code');
  const stateText = $('state-text');
  const retry = $('retry');
  const count = $('count');
  const api = $('api');
  const apiLabel = $('api-label');

  class LoadError extends Error {
    constructor(detail) {
      super(detail);
      this.detail = detail;
    }
  }

  /** Texte d'une description : `{fr, en}` dans la langue de la page, repli anglais puis français. */
  function pickText(value) {
    if (typeof value === 'string') return value;
    if (!value || typeof value !== 'object') return '';
    for (const k of [lang, 'en', 'fr']) if (typeof value[k] === 'string' && value[k].trim()) return value[k];
    return '';
  }

  /**
   * Une entrée de l'API, vérifiée champ par champ. Le slug suit la règle du
   * contrat (il compose l'URL de l'icône) ; l'URL n'est acceptée que comme
   * chemin du même site — `//hôte` et `/\hôte` partiraient ailleurs.
   */
  function normalize(p) {
    if (!p || typeof p !== 'object' || typeof p.slug !== 'string' || !SLUG.test(p.slug)) return null;
    const slug = p.slug;
    return {
      slug,
      title: typeof p.title === 'string' && p.title.trim() ? p.title.trim() : slug,
      description: pickText(p.description),
      date: typeof p.date === 'string' && DATE.test(p.date) ? p.date : '',
      url: typeof p.url === 'string' && /^\/(?![/\\])/.test(p.url) ? p.url : `/${slug}/`,
    };
  }

  async function fetchProjects() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch('/api/projects', {
        headers: { Accept: 'application/json' },
        cache: 'no-cache',
        signal: ctrl.signal,
      });
    } catch {
      throw new LoadError(ctrl.signal.aborted ? t('detail.timeout') : t('detail.network'));
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new LoadError(t('detail.http', { code: res.status }));

    let data;
    try {
      data = await res.json();
    } catch {
      throw new LoadError(t('detail.format'));
    }
    if (!Array.isArray(data)) throw new LoadError(t('detail.format'));

    const projects = data.map(normalize).filter(Boolean);
    // Des entrées toutes illisibles ne font pas une liste vide : c'est le format qui cloche.
    if (data.length > 0 && projects.length === 0) throw new LoadError(t('detail.format'));
    return projects;
  }

  const pad = (n) => String(n).padStart(2, '0');

  const SVG_NS = 'http://www.w3.org/2000/svg';

  /** Flèche dessinée plutôt que prise à la fonte : → n'a pas la même chasse d'une pile mono à l'autre. */
  function arrow() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 10 10');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M0 4.5H9M5 0.5 9 4.5 5 8.5');
    svg.append(path);
    return svg;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function row(p, i) {
    const li = el('li', 'row');

    const ref = el('span', 'c-ref', `[${pad(i + 1)}]`);
    ref.setAttribute('aria-hidden', 'true');

    const icon = el('span', 'c-icon');
    icon.setAttribute('aria-hidden', 'true');
    const img = new Image(24, 24);
    img.alt = '';
    img.decoding = 'async';
    img.loading = 'lazy';
    img.addEventListener('error', () => icon.classList.add('is-missing'), { once: true });
    img.src = `/${p.slug}/favicon.svg`;
    icon.append(img);

    const name = el('span', 'c-name');
    const link = el('a', 'hit', p.title);
    link.href = p.url;
    const path = el('span', 'c-path', p.url);
    path.setAttribute('aria-hidden', 'true');
    name.append(link, path);

    const desc = el('p', 'c-desc', p.description);
    desc.id = `desc-${p.slug}`;
    if (p.description) link.setAttribute('aria-describedby', desc.id);

    const date = el('time', 'c-date', p.date);
    if (p.date) date.dateTime = p.date;

    const go = el('span', 'c-go');
    go.setAttribute('aria-hidden', 'true');
    go.append(arrow());

    li.append(ref, icon, name, desc, date, go);
    return li;
  }

  function setApi(mode) {
    api.dataset.api = mode;
    apiLabel.textContent = t(`api.${mode}`);
  }

  function showState(kind, code, text) {
    state.dataset.state = kind;
    stateCode.textContent = code;
    stateText.textContent = text;
    retry.hidden = kind !== 'error';
    state.hidden = false;
    list.hidden = true;
  }

  let seq = 0;

  async function load({ fromRetry = false } = {}) {
    const id = ++seq;
    setApi('loading');
    count.textContent = '[--]';
    showState('loading', t('state.loading.code'), t('state.loading.text'));

    let projects;
    try {
      projects = await fetchProjects();
    } catch (err) {
      if (id !== seq) return;
      setApi('offline');
      showState('error', t('state.error.code', { detail: err instanceof LoadError ? err.detail : t('detail.network') }), t('state.error.text'));
      if (fromRetry) retry.focus();
      return;
    }
    if (id !== seq) return;

    setApi('online');
    count.textContent = `[${pad(projects.length)}]`;

    if (projects.length === 0) {
      showState('empty', t('state.empty.code'), t('state.empty.text'));
      return;
    }

    list.replaceChildren(...projects.map(row));
    list.hidden = false;
    state.hidden = true;
  }

  retry.addEventListener('click', () => load({ fromRetry: true }));

  load();
})();
