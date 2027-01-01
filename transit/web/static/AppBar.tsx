// The bar of the static build: the app's own name, the search box, and what this version is and is not.
import { useEffect, useRef } from 'react';
import { Mark } from '../src/Brand';

export default function AppBar() {
  const about = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (location.hash === '#about') about.current?.showModal(); }, []);
  return <header className="appbar">
    <a className="brand" href="./"><Mark size={36} /><span><b className="app-name">Charlie Maps</b></span></a>
    <div className="cm-bar-search" id="cm-bar-search" />
    <button className="btn small cm-about-open" onClick={() => about.current?.showModal()} aria-haspopup="dialog">About</button>
    <dialog ref={about} className="card cm-about" aria-labelledby="cm-about-h" onClick={e => { if (e.target === about.current) about.current?.close(); }}>
      <div>
        <h2 id="cm-about-h">About Charlie Maps</h2>
        <p>A map and trip planner for the MBTA, made by a rider. It is not an MBTA product, and the MBTA has not endorsed it.</p>
        <h3>How it works</h3>
        <p>This is a set of plain files. Search and trip planning run in your browser, from the published timetable. Live times come straight from the MBTA's public service to your browser.</p>
        <p>The MBTA answers 20 live requests a minute for each internet connection. If several people share yours, live times can pause for a minute. The timetable keeps working.</p>
        <h3>Your data</h3>
        <p>Saved trips, history and recent places stay in this browser. There is no account and no tracking. Your location is used on this device; a trip planned from it is worked out here. GitHub, which hosts the page, and the MBTA see your internet address, as any website does.</p>
        <h3>Not in this version</h3>
        <ul>
          <li>Sharing your live location with other people: it needs a server. You can still share a trip as a link.</li>
          <li>Alerts when the app is closed: they need a server. “Ding me” rings while the app is open.</li>
          <li>Saved trips on several devices: each browser keeps its own.</li>
        </ul>
        <h3>Credits</h3>
        <p>Timetables, stops, station layouts, fares and live times: data provided by <a href="https://www.mbta.com/developers" target="_blank" rel="noreferrer">MassDOT and the MBTA</a>, used under the <a href="https://cdn.mbta.com/sites/default/files/2023-08/mbta-massdot-develop-license-agreement.pdf" target="_blank" rel="noreferrer">MassDOT Developers License Agreement</a>. It may be wrong or out of date.</p>
        <p>Buses of other companies, when you switch them on in Map options: each company's page in the app names its source and licence. Land beyond Greater Boston: Natural Earth, public domain.</p>
        <p>Land, water and platform positions: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, under the <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">Open Database License</a>. The simplified shapes are in <a href="./data/basemap.json">basemap.json</a>, under the same licence.</p>
        <p>The 3D station maps are drawn by this app from the MBTA's station data. They are not survey plans: do not use them in an emergency.</p>
        <form method="dialog"><button className="btn primary">Close</button></form>
      </div>
    </dialog>
  </header>;
}
