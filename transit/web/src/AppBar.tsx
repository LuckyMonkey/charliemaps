import { useEffect, useRef, useState } from 'react';
import { apiPath } from './plugins/api';

type Me = { signedIn: boolean; handle?: string; name?: string };
const GO = 'https://go.fridge.run';
const ASSETS = `${GO}/assets`;

/* The fridge.run bar, the same as every go page (go's fridge-ui2.css draws it): the fridge and the app's name, the
   search box, your picture. Your picture opens one panel with everything about you; Escape or a click outside closes
   it. Signed out, the way back to fridge.run stays in the bar. */
export default function AppBar() {
  const [me, setMe] = useState<Me>({ signedIn: false });
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const chip = useRef<HTMLAnchorElement>(null);
  useEffect(() => { fetch(apiPath('api/v1/me'), { cache: 'no-store' }).then(r => r.ok ? r.json() : { signedIn: false }).then(setMe).catch(() => setMe({ signedIn: false })); }, []);
  const show = (on: boolean) => {
    if (!on && open) { setClosing(true); window.setTimeout(() => setClosing(false), 260); }   // the bar stays unclipped while it fades
    setOpen(on);
  };
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (bar.current && !bar.current.querySelector('.bar-panel')?.contains(e.target as Node) && !chip.current?.contains(e.target as Node)) show(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { show(false); chip.current?.focus({ preventScroll: true }); } };
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  });
  const handle = (me.handle || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  const avatar = `${GO}/settings/avatar/${encodeURIComponent(handle)}.webp?s=64`;
  const cls = 'appbar' + (open ? ' me-open' : '') + (closing ? ' me-closing' : '');
  return <header className={cls} ref={bar}>
    <a className="brand" href={`${GO}/`}><img src={`${ASSETS}/logo-mark.png`} srcSet={`${ASSETS}/logo-mark@2x.png 2x`} width="42" height="48" alt="" /><span><b className="app-name">Charlie Maps</b> <span className="house">· fridge.run</span></span></a>
    <div className="cm-bar-search" id="cm-bar-search" />
    {me.signedIn ? <>
      <a ref={chip} className="chip me-chip" href={`${GO}/settings/`} title={`${me.name || me.handle} · your settings`} aria-label={`You (${me.name || me.handle})`}
         aria-haspopup="true" aria-expanded={open} aria-controls="bar-more"
         onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); show(!open); }}>
        <img className="me-av" src={avatar} width="34" height="34" alt="" />
      </a>
      <div className="me bar-panel" id="bar-more" aria-label="You" onClick={e => { if ((e.target as HTMLElement).closest('a')) show(false); }}>
        <div className="bp-head"><img className="bp-av" src={avatar} width="48" height="48" alt="" /><span><b>{me.name || me.handle}</b><small>@{handle}</small></span></div>
        <a className="bar-link" href={`${GO}/`}><span aria-hidden="true">🏠</span> Home</a>
        <a className="bar-link" href={`${GO}/settings/`}><span aria-hidden="true">🙂</span> Profile</a>
        <a className="bar-link" href={`${GO}/settings/preferences`}><span aria-hidden="true">🎛️</span> Preferences</a>
        <a className="bar-link" href={`${GO}/report?from=${encodeURIComponent(location.pathname + location.search)}`}><span aria-hidden="true">🧯</span> Report a problem</a>
        <a className="bar-link" href="https://fridge.run/"><span aria-hidden="true">↩️</span> Back to fridge.run</a>
        <a className="bar-link bp-small" href={`${GO}/settings/preferences#bar`}><span aria-hidden="true">🧩</span> Customize this bar</a>
        <a className="bar-link signout" href={`${GO}/logout`}><span aria-hidden="true">🚪</span> Sign out</a>
      </div>
    </> : <div className="me"><a className="back-btn" href="https://fridge.run/" title="Back to fridge.run"><picture><source type="image/webp" srcSet={`${ASSETS}/back-button.webp 1x, ${ASSETS}/back-button@2x.webp 2x`} /><img src={`${ASSETS}/back-button.png`} srcSet={`${ASSETS}/back-button@2x.png 2x`} width="154" height="36" alt="Back to fridge.run" /></picture></a></div>}
  </header>;
}
