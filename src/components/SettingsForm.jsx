import { NumberInput, Toggle } from './common.jsx';

function Field({ label, suffix, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="input-group">
        {children}
        {suffix && <span className="suffix">{suffix}</span>}
      </span>
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

/** Kalkylinställningar: timkostnad, tid per komponent och påslag. compact = kortversion i skåpvyn. */
export default function SettingsForm({ settings, setSettings, compact = false }) {
  const set = (k) => (v) => setSettings((s) => ({ ...s, [k]: v ?? 0 }));
  const setBool = (k) => (v) => setSettings((s) => ({ ...s, [k]: v }));
  const manual = settings.timeMode === 'perCabinet';

  return (
    <div className={`settings-form ${compact ? 'compact' : ''}`}>
      <label className="field span-2">
        <span className="field-label">Monteringstid</span>
        <select className="input" value={settings.timeMode} onChange={(e) => setSettings((s) => ({ ...s, timeMode: e.target.value }))}>
          <option value="perComponent">Räknas ut: komponenter × minuter per komponent</option>
          <option value="perCabinet">Anges manuellt: timmar per skåp</option>
        </select>
        {!compact && (
          <span className="hint">
            {manual
              ? 'Du skriver in antal timmar för varje skåp, i skåpvyn innan du genererar eller i offerten. Tid per komponent används inte.'
              : 'Tiden räknas ut från antalet komponenter i skåpet.'}
          </span>
        )}
      </label>
      <Field label="Timkostnad" suffix="kr/h" hint={compact ? null : 'Din kostnad för en arbetstimme.'}>
        <NumberInput value={settings.hourlyRate} onCommit={set('hourlyRate')} allowEmpty={false} />
      </Field>
      {!manual && (
        <Field label="Tid per komponent" suffix="min" hint={compact ? null : 'Gäller alla artiklar som inte har en egen tid i artikellistan.'}>
          <NumberInput value={settings.minutesPerComponent} onCommit={set('minutesPerComponent')} allowEmpty={false} />
        </Field>
      )}
      <Field label="Påslag material" suffix="%" hint={compact ? null : 'Läggs på materialkostnaden för att få försäljningspris.'}>
        <NumberInput value={settings.materialMarkup} onCommit={set('materialMarkup')} allowEmpty={false} />
      </Field>
      <Field label="Påslag arbete" suffix="%" hint={compact ? null : 'Läggs på arbetskostnaden för att få försäljningspris.'}>
        <NumberInput value={settings.laborMarkup} onCommit={set('laborMarkup')} allowEmpty={false} />
      </Field>
      {!compact && (
        <>
          {!manual && (
            <Field label="Fast tid per skåp" suffix="min" hint="Läggs på varje genererat skåp, t.ex. provning, märkning och dokumentation.">
              <NumberInput value={settings.fixedMinutesPerCabinet} onCommit={set('fixedMinutesPerCabinet')} allowEmpty={false} />
            </Field>
          )}
          <Field label="Antal ”-” räknas som" suffix="st" hint="Vissa rader (oftast kablar) har antal ”-” i underlaget.">
            <NumberInput value={settings.dashQty} onCommit={set('dashQty')} allowEmpty={false} />
          </Field>
          <label className="field">
            <span className="field-label">Räkna komponenter som</span>
            <select className="input" value={settings.countMode} onChange={(e) => setSettings((s) => ({ ...s, countMode: e.target.value }))}>
              <option value="qty">Summa av antal (3 plintar = 3 komponenter)</option>
              <option value="rows">Antal rader (en rad = en komponent)</option>
            </select>
          </label>
          <div className="field span-2">
            <span className="field-label">Specialrader i underlaget</span>
            <Toggle checked={settings.includeNA} onChange={setBool('includeNA')}>
              Ta med rader som är N/A för panelbyggare (kolumn K, <code>N/A_FOR_PANEL_BUILDER</code> – normalt kablar och fältutrustning som inte
              byggs in)
            </Toggle>
            <Toggle checked={settings.priceCalDelivery} onChange={setBool('priceCalDelivery')}>
              Ta betalt för material som CAL levererar (kolumn J, <code>CAL_DELIVERY</code>). Monteringstiden räknas alltid.
            </Toggle>
          </div>
        </>
      )}
    </div>
  );
}
