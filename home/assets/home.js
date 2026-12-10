// Accueil de f12.suns.red : textes fr/en et cartes des projets, lues sur
// GET /api/projects (format dans CONTRACT.md, à la racine du dépôt).
//
// La langue est posée sur <html lang> par le script inline de index.html,
// avant le premier paint (fr si navigator.language commence par « fr »,
// anglais sinon). Ce fichier se contente de la relire.

(() => {
  'use strict';

  const lang = document.documentElement.lang === 'fr' ? 'fr' : 'en';

  // ---------- textes ----------

  const DICT = {
    en: {
      'meta.description': 'F12 — a directory of creations on suns.red: small apps, games and experiments.',
      'list.label': 'Projects',
      'state.loading': 'Loading…',
      'state.error': 'The project list could not be loaded ({detail}).',
      'state.empty': 'No public project for now.',
      'state.retry': 'Retry',
      'detail.network': 'network',
      'detail.timeout': 'timeout',
      'detail.format': 'unexpected format',
      'detail.http': 'HTTP {code}',
      'foot.kicker': 'Directory of creations',
    },
    fr: {
      'meta.description': 'F12 — répertoire de créations sur suns.red : petites applis, jeux et expériences.',
      'list.label': 'Projets',
      'state.loading': 'Chargement…',
      'state.error': 'Impossible de charger la liste des projets ({detail}).',
      'state.empty': 'Aucun projet public pour l’instant.',
      'state.retry': 'Réessayer',
      'detail.network': 'réseau',
      'detail.timeout': 'délai dépassé',
      'detail.format': 'format inattendu',
      'detail.http': 'HTTP {code}',
      'foot.kicker': 'Répertoire de créations',
    },
  };

  function t(key, vars) {
    const s = DICT[lang][key] ?? DICT.en[key] ?? key;
    return vars ? s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : s;
  }

  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-content]')) el.setAttribute('content', t(el.dataset.i18nContent));

  // ---------- projets ----------

  const SLUG = /^[a-z0-9][a-z0-9-]{0,31}$/;
  const TIMEOUT_MS = 8000;

  const $ = (id) => document.getElementById(id);
  const list = $('list');
  const state = $('state');
  const stateText = $('state-text');
  const retry = $('retry');

  class LoadError extends Error {}

  /** Texte d'une description : `{fr, en}` dans la langue de la page, repli anglais puis français. */
  function pickText(value) {
    if (typeof value === 'string') return value;
    if (!value || typeof value !== 'object') return '';
    for (const k of [lang, 'en', 'fr']) if (typeof value[k] === 'string' && value[k].trim()) return value[k];
    return '';
  }

  /**
   * Une entrée de l'API, vérifiée champ par champ. Le slug suit la règle du
   * contrat (il compose l'URL de la miniature) ; l'URL n'est acceptée que comme
   * chemin du même site — `//hôte` et `/\hôte` partiraient ailleurs.
   */
  function normalize(p) {
    if (!p || typeof p !== 'object' || typeof p.slug !== 'string' || !SLUG.test(p.slug)) return null;
    const slug = p.slug;
    return {
      slug,
      title: typeof p.title === 'string' && p.title.trim() ? p.title.trim() : slug,
      description: pickText(p.description),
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

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function card(p) {
    const li = el('li', 'panel card');

    const frame = el('div', 'frame');
    const img = new Image(720, 450);
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener(
      'error',
      () => {
        frame.classList.add('is-missing');
        img.src = `/${p.slug}/favicon.svg`;
      },
      { once: true },
    );
    img.src = `/assets/thumbs/${p.slug}.webp`;
    frame.append(img);

    const name = el('h3', 'name');
    const link = el('a', 'hit');
    link.href = p.url;
    link.append(el('span', 'label', p.title));
    name.append(link);

    li.append(frame, name);
    if (p.description) {
      const desc = el('p', 'desc', p.description);
      desc.id = `desc-${p.slug}`;
      link.setAttribute('aria-describedby', desc.id);
      li.append(desc);
    }
    return li;
  }

  function showState(kind, text) {
    state.dataset.state = kind;
    stateText.textContent = text;
    retry.hidden = kind !== 'error';
    state.hidden = false;
    list.hidden = true;
  }

  let seq = 0;

  async function load({ fromRetry = false } = {}) {
    const id = ++seq;
    showState('loading', t('state.loading'));

    let projects;
    try {
      projects = await fetchProjects();
    } catch (err) {
      if (id !== seq) return;
      showState('error', t('state.error', { detail: err instanceof LoadError ? err.message : t('detail.network') }));
      if (fromRetry) retry.focus();
      return;
    }
    if (id !== seq) return;

    if (projects.length === 0) {
      showState('empty', t('state.empty'));
      return;
    }

    list.replaceChildren(...projects.map(card));
    list.hidden = false;
    state.hidden = true;
  }

  retry.addEventListener('click', () => load({ fromRetry: true }));

  load();
})();
