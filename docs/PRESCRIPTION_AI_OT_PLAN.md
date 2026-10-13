# IndHMS — Prescription, Voice, AI & Operation Theatre Plan

Status: proposal · 2026-10-13

## 0. Where we are today

- **Doctor Station** (`DoctorVisitDesk.jsx`) has vitals, complaints, ICD diagnosis, clinical notes, follow-up, diet and service orders. It has **no medicine prescription and no printed Rx**.
- An earlier Rx build (commits `3c9471b`, `20019f1`) had specialty template packs, a letterhead upload with PDF→PNG rasterising, a drag-to-position editor and `prescriptionPdf.js` (pdfkit). **The current working tree deletes all of it, plus `pharmacy.js`**, and that deletion isn't committed yet. Recommendation: rebuild on the new design below, but reuse proven pieces from git history: letterhead rasterising (`utils/pdfToImage.js`), the pdfkit renderer skeleton, and the specialty packs as seed data.
- AI: Gemini is already wired (`services/geminiLabRemarks.js`, `GEMINI_API_KEY`). All AI below reuses this client.
- OT: only an `OT_RECOVERY` ward type and bed-day tariff exist. There is no surgery workflow.

Guiding rules: **the doctor stays in control** (AI and voice only ever produce drafts), **keyboard-first speed** (an Rx in under 30 seconds), **one renderer** (what the admin previews is exactly what prints), and **per-tenant feature flags** for every new module.

---

## 1. Prescription module (doctor side)

### 1.1 Data model (new tables in `db.js`)

| Table | Purpose |
|---|---|
| `drug_master` | generic name, brand(s), form, strength, route, schedule (H / H1 / X / OTC), therapeutic class, pediatric mg/kg dose, max dose. Global seed plus per-tenant additions. |
| `prescriptions` | `encounter_id`, `patient_id`, `doctor_id`, `layout_id`, `version`, status `DRAFT → SIGNED → AMENDED/CANCELLED`, `signed_at`, `pdf_key`, `language`, `share_log` |
| `prescription_items` | drug ref plus free text, dose, frequency code (`1-0-1`, `BD`, `SOS`…), timing (before/after food, bedtime), route, duration, quantity (auto-calculated), taper steps, instructions (English and regional) |
| `prescription_advice` / `advice_master` | lifestyle and diet advice snippets, multilingual |
| `rx_order_sets` | doctor's or department's saved sets, e.g. "Viral fever – adult" (medicines, investigations, advice, follow-up) |
| `patient_allergies` | drug and class allergies, captured once and checked on every Rx |

Signed prescriptions are **immutable**. Edits create a new version, and old versions stay viewable for medico-legal reasons.

### 1.2 Doctor UX
- **Smart medicine line**: type `para 650 1-0-1 af 5d` and it parses to Paracetamol 650 mg tab · 1-0-1 · after food · 5 days · qty 15. Typos are fuzzy-matched.
- **Copy last Rx**, **repeat for follow-up**, and **one-click order sets**.
- **Doctor's favourites first**: suggestions are ranked by that doctor's own prescribing history (deterministic, no AI needed).
- **Pediatric dosing**: weight from vitals plus mg/kg gives a suggested dose, with the max-dose cap shown.
- **Safety checks (rules-based, not AI)**: allergy match, duplicate therapy (same class), interaction pairs, Schedule H1/X warning (needs an extra register entry), pregnancy and lactation flags.
- Investigations ordered from the Rx go straight into `lab_orders` / `service_orders` and billing.
- Follow-up date can auto-create the next appointment.
- **Regional-language instructions** (Hindi first, then Bengali, Marathi, Tamil, Telugu…) print beside English.
- **Outputs**: print, PDF, WhatsApp/SMS link, and ABHA push (ABDM FHIR `Prescription` bundle, since ABDM is already integrated).
- Compliance: generic name printed first (NMC guidance), doctor registration number, signature, date and time.

---

## 2. Admin Rx Designer (print customisation)

Location: Settings → **Prescription Designer**. Layouts can be scoped to **hospital → department → doctor**, and the most specific one wins.

### 2.1 Page & letterhead modes
| Mode | Use case |
|---|---|
| **Pre-printed letterhead (blank paper margins)** | Hospital already has printed letterhead stock. Admin sets the **top gap and bottom gap in mm**, and IndHMS prints only the content in the blank area. |
| **Uploaded letterhead (PDF/PNG)** | Letterhead image is printed as the background, e.g. for PDF/WhatsApp copies. |
| **Built-in header** | IndHMS composes logo, hospital name, doctor name, qualifications, reg. no., timings and contact from masters. |

You can combine modes: **"Print = pre-printed mode, PDF/WhatsApp = uploaded letterhead"**, so the same Rx goes on paper stock and digitally with the header.

### 2.2 Controls
- Paper: A4 / A5 / Letter / custom, portrait or landscape.
- **Margins in mm (top, bottom, left, right)** with a live ruler overlay on the preview, plus a **calibration test print** (prints a grid with mm marks so staff can fine-tune for their printer).
- Printer offset X/Y in mm, for printers that feed slightly off.
- **Sections**: show/hide, drag to reorder, rename the label. Sections: patient strip, vitals, complaints, history, examination, diagnosis, **Rx table**, investigations, advice, diet, follow-up, referral, signature, QR code, footer note.
- Patient strip fields: pick from name, age/sex, UHID, ABHA, phone, address, weight, BP, date, token, department.
- Rx table style: table vs. list, columns (dose, frequency, timing, duration, qty, instructions), Hindi/regional column, "℞" symbol style.
- Typography: font family (including Devanagari support), base size, heading colour, line spacing, compact mode for A5.
- Footer: doctor signature image or blank line, stamp, "valid for X days", emergency contact, custom note.
- Multi-page: repeat the patient strip on page 2+, page numbers, "continued…" marker.
- Watermark (e.g. "DUPLICATE" on reprints), QR code linking to the verified digital copy.
- **Start from a template gallery**: the Clinical Case Sheet (2.3), modern, classic, minimal and specialty-specific layouts.
- Version history of layouts and rollback.

### 2.3 Built-in template #1: "Clinical Case Sheet" (from the hospital's Canva design)

A one-page A4 layout. It has a **blank top area for the pre-printed letterhead** ending at a thin rule, and a blank bottom area for the letterhead footer. Both gaps are admin-adjustable in mm.

| Block | Fields (each can be toggled or renamed by the admin) |
|---|---|
| **Patient details** | Name, Age, Gender, OP Visit No., UHID, Date, Phone, C/O (care of), Address, **Patient photo** (right corner) |
| **Vitals row** | WT, BP, PR, SpO2, Temp, LMP date (auto-hidden for male patients) |
| **General examination row** | Pallor, Edema, Icterus, Cyanosis, Clubbing, Tongue |
| **History** | Chief complaint (C/C), Past medical history (PMH), Past medication, Family history (FH), Investigations |
| **Systemic examination** | P/A, CNS, CVS, Chest, Local examination findings |
| **Diagnosis & treatment** (2 columns) | Left: Provisional diagnosis, **℞ medicines**. Right: Care & advice, Diet & general instructions |
| **Extra notes** | free text |

What this needs in the Doctor Station, so every printed field has a matching input:
- **New structured inputs**: general exam (quick chips, e.g. Pallor: Nil / + / ++), systemic exam (P/A, CNS, CVS, Chest, Local), PMH, past medication, family history, LMP date, OP visit no., patient photo (webcam capture at the front desk).
- **"Normal exam" one-click** fills standard normal findings (e.g. "CVS: S1 S2 heard, no murmur"), and the doctor edits only what's abnormal. Each hospital can edit these defaults.
- **Two print styles from the same layout**:
  - **Filled**: the typed or dictated data is printed.
  - **Blank pad**: only labels are printed, with writing space, for doctors who prefer handwriting.
- **Section height control**: fixed height (keeps the paper form look) or auto-grow (expands with content and flows to page 2 if needed).

### 2.4 Rendering
One server-side renderer (pdfkit, extending the existing `labReportPdf.js` patterns) driven by a JSON **layout schema**. The admin preview *is* the generated PDF, so preview and print never drift apart. Uploaded PDF letterheads are rasterised once at upload time.

---

## 3. Speech-to-text (everywhere it helps)

**Phase A (fast, free):** a reusable `<MicButton>` / `useDictation()` hook on every free-text field (complaints, history, examination, clinical notes, advice, ward nursing notes, lab remarks, discharge summary, OT notes).
- Browser Web Speech API, `en-IN` and `hi-IN`, with live interim text.
- Voice commands: "next field", "new line", "full stop", "add medicine paracetamol 650 twice daily for 5 days", where the last one goes through the same Rx parser.
- Graceful fallback (button hidden) on browsers without support.

**Phase B (ambient AI scribe):** "Record consultation" captures doctor–patient conversation audio, the server transcribes it (Gemini audio / Google STT), and the transcript goes to the AI, which **fills a structured draft** (complaints, history, exam, diagnosis, plan, advice) for the doctor to accept or edit field by field.
- Patient consent checkbox. Audio is deleted after transcription by default. Every use is logged in `audit_trails`.

---

## 4. AI assist (Gemini, draft-only)

| Where | What it does |
|---|---|
| Complaints + vitals | Suggests likely **ICD diagnoses** (ranked, with reasoning) |
| Diagnosis | Suggests a **treatment plan / order set**, preferring the doctor's own past Rx for that diagnosis |
| Rx | Plain-language **patient instructions**, translated into the patient's language |
| Notes | Cleans up dictated text into structured SOAP notes |
| Lab | Already live: AI lab remarks |
| Ward / discharge | Drafts the **discharge summary** from encounter data |
| OT | Drafts the **operative note** from the dictated procedure and template |
| Patient history | "Summarise last 5 visits" side panel on the Doctor Station |
| Admin | Natural-language reports ("OPD count by department last month") — later phase |

Guardrails:
- Every AI output is labelled **"AI draft – review"** and needs a doctor click to accept.
- No patient name, phone or UHID is sent (de-identified payloads).
- Per-tenant on/off switch, per-user rate limits, and every prompt/response hash goes to the audit log.
- Drug safety is **never** AI-only; rules-based checks always run.

---

## 5. Operation Theatre (OT) management

### 5.1 Masters
OT rooms (with equipment), surgery/procedure catalogue (default duration, specialty, package price linked to `billing_tariffs`), surgical teams, anaesthesia types, consumable and implant kits linked to `store_items`, and configurable checklist templates.

### 5.2 Workflow (state machine with safety gates)
`REQUESTED → SCHEDULED → PRE_OP_READY → IN_OT → RECOVERY → COMPLETED` (or `CANCELLED` with a reason code)

1. **Booking**: drag-and-drop OT calendar per room. Conflict detection checks room, surgeon, anaesthetist and patient. Emergency slot override.
2. **Pre-op / PAC**: ASA grade, Mallampati, fitness, investigations checklist, NPO status, blood arranged, site marking. **Consent upload / e-sign**.
3. **WHO Surgical Safety Checklist**: *Sign In, Time Out, Sign Out*. The next state can't start until the previous phase is signed.
4. **Intra-op record**: team, timestamps (in-room, anaesthesia start, incision, closure, out), anaesthesia chart (vitals grid, drugs, fluids), blood transfusion log, swab/instrument count, specimens auto-creating `lab_orders` for histopathology.
5. **Implants and consumables**: scan or select from the store, record the serial/batch number, auto-deduct stock, auto-add to the bill.
6. **Operative note**: template plus voice plus AI draft, then signed by the surgeon.
7. **Recovery**: transfer to the existing `OT_RECOVERY` ward bed, Aldrete score, post-op orders flowing into ward treatments, step-down to the ward.
8. **Billing**: surgery package, surgeon/anaesthetist fees, OT charges per hour, consumables, all synced through the existing billing bridge.

### 5.3 Boards & analytics
Live OT status board (TV display mode), daily OT list print, utilisation %, first-case on-time start, turnaround time, cancellation reasons, surgeon-wise volume.

### 5.4 Roles
OT coordinator, surgeon, anaesthetist, OT nurse/scrub, plus read-only for ward staff.

---

## 6. Cross-cutting

- **Feature flags per tenant**: `rx`, `rx_designer`, `voice`, `ai_scribe`, `ai_suggest`, `ot`.
- **Audit**: every sign, amend, print, share, AI use and checklist step is recorded in `audit_trails`.
- **Performance**: drug search served from Redis (already in stack), PDF render under 1 s, PDFs cached in GCS.
- **Offline-tolerant drafts**: autosave every few seconds, so a dropped network doesn't lose an Rx.
- **Manual and tour**: update `USER_MANUAL.md`, `ManualPage.jsx` and `tourSteps.js` for each phase.

## 7. Delivery sequence (rough)

| Phase | Scope | Est. |
|---|---|---|
| 1 | Drug master, Rx data model, doctor Rx pad, safety rules, basic print | 2–3 wk |
| 2 | Rx Designer: margins/gaps, 3 letterhead modes, sections, calibration print, scoping | 2 wk |
| 3 | Voice dictation (Phase A) across all text fields | 1 wk |
| 4 | AI suggestions (diagnosis, plan, instructions, visit summary) | 1–2 wk |
| 5 | OT module: masters, booking, PAC, WHO checklist, intra-op, recovery, billing | 4–5 wk |
| 6 | Ambient AI scribe, ABHA Rx push, OT analytics, multilingual expansion | 2–3 wk |

## 8. Decisions needed

1. **Deleted Rx/letterhead/pharmacy code**: was the deletion intentional? Recommendation: keep it deleted and rebuild per this plan, reusing selected files from history.
2. **Canva case sheet** (section 2.3): should the extra history and exam fields be **mandatory for every OPD visit**, or only shown when a department or doctor uses this layout? Recommendation: show them only when the layout uses them.
3. **AI cost**: OK to use the existing Gemini key for all AI features, with a per-tenant monthly cap?
4. **Languages** for printed instructions beyond Hindi.
5. **Start order**: Rx (phases 1–2) first, or OT first?
