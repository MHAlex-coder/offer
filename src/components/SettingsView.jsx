import { DEFAULT_SETTINGS } from '../lib/calc.js';
import SettingsForm from './SettingsForm.jsx';

export default function SettingsView({ settings, setSettings, onSaveWork, onOpenWork, hasWork }) {
  return (
    <div className="stack narrow">
      <section className="card">
        <div className="card-head">
          <h2>Kalkylinställningar</h2>
          <button
            className="btn ghost small"
            onClick={() => {
              if (window.confirm('Återställa kalkylinställningarna till standardvärden?')) setSettings(DEFAULT_SETTINGS);
            }}
          >
            Återställ standard
          </button>
        </div>
        <SettingsForm settings={settings} setSettings={setSettings} />
        <div className="formula">
          <strong>Så räknas det</strong>
          <div>
            {settings.timeMode === 'perCabinet'
              ? 'Tid = timmarna du anger för varje skåp'
              : 'Tid = komponenter × minuter per komponent + fast tid per skåp'}
          </div>
          <div>Arbetskostnad = tid (h) × timkostnad</div>
          <div>Försäljningspris = material × (1 + påslag material) + arbete × (1 + påslag arbete)</div>
        </div>
      </section>

      <section className="card">
        <h2>Spara och öppna arbete</h2>
        <p className="muted small">
          Allt du gör sparas automatiskt i den här webbläsaren. Vill du fortsätta på en annan dator, ha en säkerhetskopia eller skicka arbetet
          till en kollega sparar du det som en fil (JSON). Filen innehåller underlaget, priser och kopplingar, egna tider, kalkylinställningarna
          och offerten. Samma knappar finns överst på sidan, och Ctrl+S sparar.
        </p>
        <div className="btn-row">
          <button className="btn primary" onClick={onSaveWork} disabled={!hasWork}>
            Spara arbete
          </button>
          <button className="btn ghost" onClick={onOpenWork}>
            Öppna arbete
          </button>
        </div>
      </section>
    </div>
  );
}
