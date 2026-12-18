import { useEffect, useState } from 'react';
import { apiPath } from './plugins/api';

type Me = { signedIn: boolean; handle?: string; name?: string };
const ASSETS = 'https://go.fridge.run/assets';

export default function AppBar() {
  const [me, setMe] = useState<Me>({ signedIn: false });
  useEffect(() => { fetch(apiPath('api/v1/me'), { cache: 'no-store' }).then(r => r.ok ? r.json() : { signedIn: false }).then(setMe).catch(() => setMe({ signedIn: false })); }, []);
  return <header className="appbar">
    <a className="brand" href="https://go.fridge.run/"><img src={`${ASSETS}/logo-mark.png`} srcSet={`${ASSETS}/logo-mark@2x.png 2x`} width="42" height="48" alt="" /><span><b className="app-name">Charlie Maps</b> <span className="house">· fridge.run</span></span></a>
    <div className="cm-bar-search" id="cm-bar-search" />
    {me.signedIn && <span className="chip me-chip">⭐ {me.name || me.handle}</span>}
    <div className="me"><a className="back-btn" href="https://fridge.run/" title="Back to fridge.run"><picture><source type="image/webp" srcSet={`${ASSETS}/back-button.webp 1x, ${ASSETS}/back-button@2x.webp 2x`} /><img src={`${ASSETS}/back-button.png`} srcSet={`${ASSETS}/back-button@2x.png 2x`} width="154" height="36" alt="Back to fridge.run" /></picture></a>{me.signedIn && <a className="btn small signout" href="https://go.fridge.run/logout" title="Sign out">🚪<span className="lbl"> Sign out</span></a>}</div>
  </header>;
}
