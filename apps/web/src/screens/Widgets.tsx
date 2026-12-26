import { useState } from 'preact/hooks';
import type { Device } from '../api/client';
import type { ControlState } from '../control/session';
import { clockTime } from '../ui/format';
import { printURL } from '../ui/ink';

/** One line of state, never a live intensity. */
export function widgetLine(s: ControlState) {
  if (s.link === 'lost' || s.link === 'ended') return s.ackAt === null ? 'Sin enlace' : `Sin enlace · ${clockTime(s.ackAt)}`;
  if (s.link === 'connecting') return 'Conectando';
  if (s.simulated) return 'Simulador';
  return s.acknowledged > 0 ? 'En contacto' : 'En reposo';
}

type Size = '2x2' | '4x2';

// Preview of the planned native home-screen widgets. Tapping a widget opens the control.
export function Widgets({ device, live, open }: { device: Device; live: ControlState; open: () => void }) {
  const [sizes, setSizes] = useState<Record<Size, boolean>>({ '2x2': true, '4x2': true });
  const [showTime, setShowTime] = useState(true);
  const owner = device.owner ? device.name : (device.ownerName ?? device.name);
  const line = widgetLine(live);
  const now = new Date();
  const clock = now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', hour12: false });
  const date = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <section class="side widgets" aria-labelledby="widgets-title">
      <div class="folio">Android · Próximamente</div>
      <h1 id="widgets-title">Widgets</h1>
      <p class="intro">
        Una persona y una línea de estado. Tocar el widget abre el control de {owner}; el widget nunca envía intensidad.
      </p>
      <div class="widgets-grid">
        <div class="home" aria-label="Vista previa de la pantalla de inicio">
          <div class="android-status" aria-hidden="true">
            <span>{clock}</span>
          </div>
          <div class="home-time" aria-hidden="true">
            {clock}
          </div>
          <div class="home-date" aria-hidden="true">
            {date[0]!.toUpperCase() + date.slice(1)}
          </div>
          <div class="home-widgets">
            {sizes['2x2'] && (
              <button class="widget w2" onClick={open} aria-label={`Widget 2 por 2. ${owner}: ${line}. Abre el control.`}>
                <span class="size">2 × 2</span>
                <img alt="" src={printURL()} />
                <span class="wtext">
                  <strong>{owner}</strong>
                  <small>{line}</small>
                </span>
              </button>
            )}
            {sizes['4x2'] && (
              <button class="widget w4" onClick={open} aria-label={`Widget 4 por 2. ${owner}: ${line}. Abre el control.`}>
                <span class="size">4 × 2</span>
                <img alt="" src={printURL()} />
                <span class="wtext">
                  <strong>{owner}</strong>
                  <small>
                    {line}
                    {showTime && live.ackAt !== null && live.link === 'up' ? ` · ${clockTime(live.ackAt)}` : ''}
                  </small>
                </span>
              </button>
            )}
          </div>
          <div class="homebar" />
        </div>
        <div class="widget-config">
          <h2 class="section-title">Configuración</h2>
          <label class="formrow">
            Widget 2 × 2
            <input type="checkbox" checked={sizes['2x2']} onChange={(e) => setSizes({ ...sizes, '2x2': e.currentTarget.checked })} />
          </label>
          <label class="formrow">
            Widget 4 × 2
            <input type="checkbox" checked={sizes['4x2']} onChange={(e) => setSizes({ ...sizes, '4x2': e.currentTarget.checked })} />
          </label>
          <label class="formrow">
            Hora de la última confirmación
            <input type="checkbox" checked={showTime} onChange={(e) => setShowTime(e.currentTarget.checked)} />
          </label>
          <p class="sub pad">Los widgets nativos llegarán con la app de Android. Esta página muestra cómo se verán.</p>
        </div>
      </div>
    </section>
  );
}
