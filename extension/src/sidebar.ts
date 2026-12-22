/**
 * The labelled left sidebar (see sidebarlabels.ts). In Simple mode each icon
 * gets its name beside it, and a button at the bottom of the bar folds it back
 * to icons only; the choice is kept in this browser. Full mode keeps the stock
 * icon-only bar. "Sidebar Labels" is also a command (View menu and search).
 *
 * The bar's width comes from CSS (style/sidebar.css, keyed to
 * `data-kg-sidebar-labels` on the body); Lumino lays the bar out itself, so it
 * is asked to measure again whenever the width changes.
 */
import { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { Widget } from '@lumino/widgets';

import { LABELS_KEY, readLabels, sidebarLabel } from './sidebarlabels';

export const CMD_SIDEBAR_LABELS = 'course-kit:sidebar-labels';

const FOLD_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M15 6l-6 6 6 6"/></svg>';

function storedLabels(): boolean {
  try {
    return readLabels(window.localStorage.getItem(LABELS_KEY));
  } catch {
    return true;
  }
}

export const sidebarLabels: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:sidebar-labels',
  description: 'Text labels beside the left sidebar icons in Simple mode, foldable to icons only.',
  autoStart: true,
  activate: (app: JupyterFrontEnd) => {
    let shown = storedLabels();

    /** The left sidebar's tab bar, reached through LabShell's private handler. */
    const bar = (): Widget | undefined =>
      (app.shell as unknown as { _leftHandler?: { sideBar?: Widget } })._leftHandler?.sideBar;

    const fold = document.createElement('button');
    fold.type = 'button';
    fold.className = 'kg-sidebar-fold';
    fold.innerHTML = FOLD_ICON;

    /** Ask Lumino to lay the bar out again at its new CSS width. */
    const refit = () => {
      bar()?.parent?.fit();
    };

    /** Put each tab's name on it, for the CSS to show. */
    const label = () => {
      const node = bar()?.node;
      if (!node) {
        return;
      }
      node.classList.add('kg-sidebar-labelled');
      for (const tab of Array.from(node.querySelectorAll<HTMLElement>('.lm-TabBar-tab'))) {
        const own = tab.querySelector('.lm-TabBar-tabLabel')?.textContent ?? '';
        const text = sidebarLabel(tab.dataset.id ?? '', own, tab.title ?? '');
        if (tab.dataset.kgLabel !== text) {
          tab.dataset.kgLabel = text;
        }
        // The shown label may be cut short; screen readers get the whole name.
        const full = sidebarLabel(tab.dataset.id ?? '', own, tab.title ?? '', Infinity);
        if (full && tab.getAttribute('aria-label') !== full) {
          tab.setAttribute('aria-label', full);
        }
      }
      if (fold.parentElement !== node) {
        node.append(fold);
      }
    };

    const apply = () => {
      document.body.dataset.kgSidebarLabels = shown ? 'on' : 'off';
      fold.title = shown
        ? 'Fold the sidebar to icons only'
        : 'Show the names of the sidebar panels';
      fold.setAttribute('aria-label', fold.title);
      fold.setAttribute('aria-expanded', String(shown));
      label();
      refit();
      app.commands.notifyCommandChanged(CMD_SIDEBAR_LABELS);
    };

    const toggle = () => {
      shown = !shown;
      try {
        window.localStorage.setItem(LABELS_KEY, shown ? 'on' : 'off');
      } catch {
        // Blocked storage: the choice lasts for this visit.
      }
      apply();
    };

    fold.addEventListener('click', toggle);
    app.commands.addCommand(CMD_SIDEBAR_LABELS, {
      label: 'Sidebar Labels',
      caption: 'Show the names of the sidebar panels next to their icons (Simple mode)',
      isToggled: () => shown,
      // Labels show only in Simple mode.
      isEnabled: () => document.body.dataset.kgMode === 'simple',
      execute: toggle
    });

    // Simple and Full mode change the bar's width too (labels show in Simple
    // only), and panels come and go: label and measure again on each.
    const watch = new MutationObserver(records => {
      if (records.some(r => r.attributeName === 'data-kg-mode')) {
        refit();
        app.commands.notifyCommandChanged(CMD_SIDEBAR_LABELS);
      }
    });
    watch.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-kg-mode']
    });

    void app.restored.then(() => {
      apply();
      const node = bar()?.node;
      if (node) {
        let queued = 0;
        new MutationObserver(() => {
          queued ||= requestAnimationFrame(() => {
            queued = 0;
            label();
          });
        }).observe(node, {
          childList: true,
          subtree: true,
          // A panel's tooltip can change after it is added.
          attributes: true,
          attributeFilter: ['title']
        });
      }
    });
  }
};
