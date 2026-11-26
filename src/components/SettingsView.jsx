import { useRef } from 'react';
import { DEFAULT_SETTINGS } from '../lib/calc.js';
import { todayStr } from '../lib/utils.js';
import SettingsForm from './SettingsForm.jsx';

const BACKUP_KEYS = ['ov.prices', 'ov.aliases', 'ov.minuteOverrides', 'ov.settings', 'ov.quoteItems', 'ov.quoteMeta', 'ov.project'];

export default function SettingsView({ settings, setSettings, notify }) {
  const fileRef = useRef(null);

  const exportBackup = () => {
    const data = { app: 'offertverktyg', version: 1, exportedAt: new Date().toISOString() };
    for (const k of BACKUP_KEYS) {
      const raw = localStorage.getItem(k);
      if (raw != null) data[k] = JSON.parse(raw);
    }
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `offertverktyg-backup-${todayStr()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importBackup = async (file) => {
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'offertverktyg') throw new Error('Filen är ingen säkerhetskopia från offertverktyget.');
      if (!window.confirm('Ersätta all data i appen med säkerhetskopian?')) return;
      for (const k of BACKUP_KEYS) {
        if (k in data) localStorage.setItem(k, JSON.stringify(data[k]));
      }
      window.location.reload();
    } catch (e) {
      notify(e.message || String(e), 'error');
    }
  };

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
        <h2>Säkerhetskopia</h2>
        <p className="muted small">
          All data sparas lokalt i den här webbläsaren. Spara en säkerhetskopia om du vill flytta prislistan och offerten till en annan dator
          eller webbläsare.
        </p>
        <div className="btn-row">
          <button className="btn ghost" onClick={exportBackup}>
            Spara säkerhetskopia
          </button>
          <button className="btn ghost" onClick={() => fileRef.current?.click()}>
            Läs in säkerhetskopia
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importBackup(f);
              e.target.value = '';
            }}
          />
        </div>
      </section>
    </div>
  );
}
