import './about.css';
import { button, el, icon } from './dom';

/** What this is, who made its data, and the short line under the bar that always says the most important part of it. */

type Part = string | { text: string; href: string };

const CC_BY: Part = { text: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/' };
const ODBL: Part = { text: 'Open Database License', href: 'https://opendatacommons.org/licenses/odbl/1-0/' };
const OSM_COPYRIGHT = 'https://www.openstreetmap.org/copyright';

/** Several licenses ask for these exact notices. Keep them in step with the data credits in README.md. */
export const CREDITS: ReadonlyArray<{ data: string; notice: readonly Part[] }> = [
  {
    data: 'Buildings, roads, rivers and place names',
    notice: ['© ', { text: 'OpenStreetMap contributors', href: OSM_COPYRIGHT }, ', ', ODBL, '.'],
  },
  {
    data: 'Extra building outlines',
    notice: [
      { text: 'Overture Maps Foundation', href: 'https://docs.overturemaps.org/attribution' }, ', ', ODBL,
      ', from Google Open Buildings (', CC_BY, ') and Microsoft Global ML Building Footprints (', ODBL, ').',
    ],
  },
  {
    data: 'Building heights',
    notice: [{ text: 'Google Open Buildings 2.5D Temporal', href: 'https://sites.research.google/gr/open-buildings/temporal/' }, ', ', CC_BY, '.'],
  },
  {
    data: 'Shape of the land',
    notice: [
      'Produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. '
      + 'The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.',
    ],
  },
  {
    data: 'Forest, grass and other land cover',
    notice: [
      '© ', { text: 'ESA WorldCover', href: 'https://worldcover2021.esa.int/' },
      ' project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, ', CC_BY, '.',
    ],
  },
  {
    data: 'Barangay boundaries',
    notice: [
      'PSA and NAMRIA, through ', { text: 'OCHA on the Humanitarian Data Exchange', href: 'https://data.humdata.org/dataset/caf116df-f984-4deb-85ca-41b349d3f313/' }, ', ',
      { text: 'CC BY-IGO', href: 'https://creativecommons.org/licenses/by/3.0/igo/' }, '.',
    ],
  },
  {
    data: 'Storm rain totals',
    notice: ['PAGASA, the Olongapo City development plan and news reports, linked under each storm’s details.'],
  },
  {
    data: 'Hourly rain pattern and wind',
    notice: [
      { text: 'ERA5', href: 'https://doi.org/10.24381/cds.adbb2d47' },
      '. Contains modified Copernicus Climate Change Service information 2026. Neither the European Commission nor ECMWF is responsible for any use that may be made of it.',
    ],
  },
  {
    data: 'Tides',
    notice: [{ text: 'Weather data by Open-Meteo.com', href: 'https://open-meteo.com/' }, ', ', CC_BY, '.'],
  },
  {
    data: 'Forecast for the next days',
    notice: [{ text: 'Weather data by Open-Meteo.com', href: 'https://open-meteo.com/' }, ' from the ', { text: 'ECMWF', href: 'https://www.ecmwf.int/' }, ' ensemble forecast, ', CC_BY, '. The app turns its rain into floods.'],
  },
];

function link(text: string, href: string): HTMLAnchorElement {
  const anchor = el('a', '', text);
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noopener';
  return anchor;
}

/** The line that stays on the page, and the sheet with the rest behind its button. */
export function createAbout(): HTMLElement {
  const close = button('ui-button hud-close', () => sheet.close(), icon('close'));
  close.setAttribute('aria-label', 'Close');
  const title = el('h2', '', 'About this simulation');
  title.id = 'about-title';
  const sheet = el(
    'dialog', 'about ui-card',
    el('div', 'about-head', title, close),
    el('p', 'about-warning',
      el('strong', '', 'This is a simulation, not an official flood warning.'),
      ' Do not use it to decide whether you are safe. In a real storm, follow PAGASA and the city disaster office.'),
    el('p', '', 'Water depths, building heights, river sizes and much of the detail are estimates. A place that stays dry here can still flood.'),
    el('h3', '', 'Where the data comes from'),
    el('dl', '', ...CREDITS.flatMap(({ data, notice }) => [
      el('dt', '', data),
      el('dd', '', ...notice.map((part) => (typeof part === 'string' ? part : link(part.text, part.href)))),
    ])),
    el('p', 'ui-soft', 'The data was changed to build this model: it was cut to the city, combined, smoothed and corrected.'),
  );
  sheet.setAttribute('aria-labelledby', title.id);
  // A click on the dimmed page around the sheet lands on the dialog itself.
  sheet.addEventListener('click', (event) => {
    const box = sheet.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (event.target === sheet && !inside) sheet.close();
  });
  document.body.append(sheet);

  return el(
    'footer', 'page-note',
    el('strong', '', 'Simulation, not an official flood warning'),
    el('span', '', '© ', link('OpenStreetMap contributors', OSM_COPYRIGHT)),
    button('', () => sheet.showModal(), 'About and credits'),
  );
}
