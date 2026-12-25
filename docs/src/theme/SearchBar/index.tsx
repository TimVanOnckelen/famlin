import React, {useCallback, useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import useBaseUrl from '@docusaurus/useBaseUrl';
import styles from './styles.module.css';

// Search over the Pagefind index that `npm run build` writes to
// build/pagefind/. Everything runs in the browser; no search service is
// involved. The index doesn't exist under `npm start`.

type PagefindUIOptions = {
  element: HTMLElement;
  baseUrl: string;
  showImages: boolean;
  showSubResults: boolean;
  autofocus: boolean;
  resetStyles: boolean;
};

declare global {
  interface Window {
    PagefindUI?: new (options: PagefindUIOptions) => unknown;
  }
}

let uiLoading: Promise<void> | null = null;

function loadPagefindUI(bundleUrl: string): Promise<void> {
  if (window.PagefindUI) return Promise.resolve();
  uiLoading ??= new Promise<void>((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${bundleUrl}pagefind-ui.css`;
    document.head.appendChild(css);

    const script = document.createElement('script');
    script.src = `${bundleUrl}pagefind-ui.js`;
    script.onload = () => resolve();
    script.onerror = () => {
      uiLoading = null;
      reject(new Error('Pagefind UI failed to load'));
    };
    document.head.appendChild(script);
  });
  return uiLoading;
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export default function SearchBar(): React.ReactElement {
  const baseUrl = useBaseUrl('/');
  const [open, setOpen] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    opener.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const commandK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k';
      const slash = event.key === '/' && !isTyping(event.target);
      if (commandK || slash) {
        event.preventDefault();
        setOpen(true);
      } else if (event.key === 'Escape') {
        setOpen((wasOpen) => {
          if (wasOpen) opener.current?.focus();
          return false;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    loadPagefindUI(`${baseUrl}pagefind/`).then(
      () => {
        const element = container.current;
        if (cancelled || !element || !window.PagefindUI) return;
        element.replaceChildren();
        new window.PagefindUI({
          element,
          baseUrl,
          showImages: false,
          showSubResults: true,
          autofocus: true,
          resetStyles: true,
        });
      },
      () => {
        if (!cancelled) setUnavailable(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, baseUrl]);

  return (
    <>
      <button
        ref={opener}
        type="button"
        className={styles.button}
        aria-label="Search the docs"
        onClick={() => setOpen(true)}
      >
        <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="M14.4 12.9l4.3 4.3-1.5 1.5-4.3-4.3a7 7 0 111.5-1.5zM8.5 13.5a5 5 0 100-10 5 5 0 000 10z"
            fill="currentColor"
          />
        </svg>
        <span className={styles.label}>Search</span>
        <kbd className={styles.key}>/</kbd>
      </button>
      {open &&
        createPortal(
          <div className={styles.overlay} onMouseDown={close}>
            <div
              className={styles.dialog}
              role="dialog"
              aria-modal="true"
              aria-label="Search the docs"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                // Following a result closes the dialog.
                if ((event.target as HTMLElement).closest('a')) setOpen(false);
              }}
            >
              {unavailable ? (
                <p className={styles.unavailable}>
                  Search is built with the site. Run <code>npm run build</code> and{' '}
                  <code>npm run serve</code> to try it locally.
                </p>
              ) : (
                <div ref={container} />
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
