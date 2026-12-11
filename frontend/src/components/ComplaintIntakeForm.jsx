import { useState } from 'react';
import { Send, Sparkles, Languages } from 'lucide-react';
import { MAINTENANCE_CATEGORIES, PRIORITY_LEVELS } from '../types/agent';

const SAMPLE_COMPLAINTS = [
  {
    label: 'Lab Pipe Leak',
    data: {
      reporter_name: 'Dr. Maya Lin',
      reporter_email: 'mlin@campus.edu',
      building: 'Science Hall B',
      room_or_zone: 'Room 204 - Chemistry Lab',
      category_hint: 'PLUMBING',
      urgency_hint: 'EMERGENCY',
      description:
        'Water leaking steadily from ceiling pipe above fume hood #3 and pooling near a 120V lab outlet.',
    },
  },
  {
    label: 'HVAC Failure',
    data: {
      reporter_name: 'Prof. Arthur Pendelton',
      reporter_email: 'apendelton@campus.edu',
      building: 'North Lecture Annex',
      room_or_zone: 'Auditorium 101',
      category_hint: 'HVAC',
      urgency_hint: 'HIGH',
      description:
        'Air handling unit is blowing warm humid air and making a loud metallic rattle during morning classes.',
    },
  },
  {
    label: 'Malayalam (മലയാളം)',
    data: {
      reporter_name: 'അനന്തു കൃഷ്ണൻ',
      reporter_email: 'ananthu@campus.edu',
      building: 'മെയിൻ അക്കാദമിക് ബ്ലോക്ക്',
      room_or_zone: 'ലക്ചർ ഹാൾ 302',
      category_hint: 'ELECTRICAL',
      urgency_hint: 'HIGH',
      description:
        'ക്ലാസ് മുറിയിലെ പ്രധാന സ്വിച്ച് ബോർഡിൽ നിന്ന് തീപ്പൊരിയും പുകയും വരുന്നു. ഉടൻ പരിശോധിക്കണം.',
    },
  },
];

const UI_COPY = {
  en: {
    heading: 'Submit Campus Complaint',
    subtitle:
      'FixFlow will triage the complaint, run diagnostic lookups, and prepare a draft work order for your approval. Supports English & Malayalam.',
    reporterName: 'Reporter Name',
    reporterEmail: 'Reporter Email',
    building: 'Building',
    room: 'Room or Zone',
    category: 'Equipment / Problem Category',
    urgency: 'Urgency Information',
    description: 'Complaint Description (English or മലയാളം)',
    descPlaceholder:
      'Describe the facility hazard, exact location, and any immediate safety impact in English or Malayalam...',
    safetyNote: 'No emails or external dispatches occur until you explicitly approve the draft work order.',
    submit: 'Launch Agent Triage',
    submitting: 'Starting Agent Run...',
  },
  ml: {
    heading: 'ക്യാമ്പസ് പരാതി സമർപ്പിക്കുക',
    subtitle:
      'പരാതി പരിശോധിച്ച്, അനുയോജ്യമായ വിഭാഗത്തെ കണ്ടെത്തി, നിങ്ങളുടെ അനുമതിക്കായി വർക്ക് ഓർഡർ തയ്യാറാക്കും.',
    reporterName: 'പരാതിക്കാരന്റെ പേര് (Reporter Name)',
    reporterEmail: 'ഇമെയിൽ വിലാസം (Reporter Email)',
    building: 'കെട്ടിടം (Building)',
    room: 'മുറി / സോൺ (Room or Zone)',
    category: 'വിഭാഗം / ഉപകരണം (Category)',
    urgency: 'അടിയന്തരാവസ്ഥ (Urgency)',
    description: 'പ്രശ്നത്തിന്റെ വിവരണം (English or മലയാളം)',
    descPlaceholder: 'കേടുപാടുകളും സ്ഥലവും സുരക്ഷാ പ്രശ്നങ്ങളും വിശദമായി രേഖപ്പെടുത്തുക...',
    safetyNote: 'നിങ്ങളുടെ വ്യക്തമായ അനുമതിയില്ലാതെ ഇമെയിലുകളോ വർക്ക് ഓർഡറുകളോ അയക്കുന്നതല്ല.',
    submit: 'Launch Agent Triage',
    submitting: 'Starting Agent Run...',
  },
};

const EMPTY_FORM = {
  reporter_name: '',
  reporter_email: '',
  building: '',
  room_or_zone: '',
  category_hint: 'PLUMBING',
  urgency_hint: 'MEDIUM',
  description: '',
};

export function ComplaintIntakeForm({ onSubmit, isSubmitting, errorMessage }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [lang, setLang] = useState('en');
  const [validationError, setValidationError] = useState('');

  const copy = UI_COPY[lang] || UI_COPY.en;

  function updateField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (validationError) setValidationError('');
  }

  function applySample(sample) {
    setForm(sample.data);
    setValidationError('');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!form.reporter_name.trim() || !form.reporter_email.trim()) {
      setValidationError('Reporter name and campus email are required.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.reporter_email.trim())) {
      setValidationError('Please enter a valid campus email address.');
      return;
    }
    if (!form.building.trim() || !form.room_or_zone.trim()) {
      setValidationError('Building and room/zone are required.');
      return;
    }
    if (form.description.trim().length < 10) {
      setValidationError('Please enter at least 10 characters describing the facility issue.');
      return;
    }
    await onSubmit(form);
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{copy.heading}</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{copy.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Form language"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
          >
            <Languages className="mx-1.5 h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                lang === 'en'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLang('ml')}
              className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                lang === 'ml'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              മലയാളം
            </button>
          </div>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Samples:
        </span>
        {SAMPLE_COMPLAINTS.map((sample) => (
          <button
            key={sample.label}
            type="button"
            onClick={() => applySample(sample)}
            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {sample.label}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="reporter_name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {copy.reporterName}
            </label>
            <input
              id="reporter_name"
              type="text"
              value={form.reporter_name}
              onChange={(e) => updateField('reporter_name', e.target.value)}
              placeholder="Dr. Maya Lin"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-400"
              required
            />
          </div>

          <div>
            <label htmlFor="reporter_email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {copy.reporterEmail}
            </label>
            <input
              id="reporter_email"
              type="email"
              value={form.reporter_email}
              onChange={(e) => updateField('reporter_email', e.target.value)}
              placeholder="mlin@campus.edu"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-400"
              required
            />
          </div>

          <div>
            <label htmlFor="building" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {copy.building}
            </label>
            <input
              id="building"
              type="text"
              value={form.building}
              onChange={(e) => updateField('building', e.target.value)}
              placeholder="Science Hall B"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-400"
              required
            />
          </div>

          <div>
            <label htmlFor="room_or_zone" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {copy.room}
            </label>
            <input
              id="room_or_zone"
              type="text"
              value={form.room_or_zone}
              onChange={(e) => updateField('room_or_zone', e.target.value)}
              placeholder="Room 204 - Chemistry Lab"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-400"
              required
            />
          </div>

          <div>
            <label htmlFor="category_hint" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {copy.category}
            </label>
            <select
              id="category_hint"
              value={form.category_hint}
              onChange={(e) => updateField('category_hint', e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-400"
            >
              {MAINTENANCE_CATEGORIES.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {lang === 'ml' ? cat.mlLabel : cat.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="urgency_hint" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {copy.urgency}
            </label>
            <select
              id="urgency_hint"
              value={form.urgency_hint}
              onChange={(e) => updateField('urgency_hint', e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-400"
            >
              {PRIORITY_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="description" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            {copy.description}
          </label>
          <textarea
            id="description"
            rows={4}
            value={form.description}
            onChange={(e) => updateField('description', e.target.value)}
            placeholder={copy.descPlaceholder}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-400"
            required
          />
        </div>

        {(validationError || errorMessage) && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
          >
            {validationError || errorMessage}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">{copy.safetyNote}</p>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-600 dark:hover:bg-indigo-500"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>{isSubmitting ? copy.submitting : copy.submit}</span>
          </button>
        </div>
      </form>
    </section>
  );
}
