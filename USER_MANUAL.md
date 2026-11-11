# IndHMS User Manual  
**Indian Hospital Management System**

Portal: https://indhms.indiansoftwareservices.com

---

## 1. Overview

IndHMS supports end-to-end hospital operations for Indian healthcare facilities:

- Patient registration with **UHID** and **ABHA** linkage  
- OPD and IPD admission with ward bed management  
- Clinical documentation and investigations  
- Hospital Store inventory (linen, consumables, medicine stock)  
- Pathology / LIS  
- Billing in **INR (₹)** and discharge (Normal, DAMA, LAMA, Death)

Recommended browsers: Google Chrome or Microsoft Edge. Desktop or tablet is preferred for clinical workstations.

---

## 2. Access and sign-in

1. Open the hospital portal URL.  
2. Sign in with your issued staff credentials.  
3. Complete multi-factor authentication (MFA) when prompted.  
4. If you are assigned to more than one hospital, select the correct facility.  
5. You will enter the **Clinical** workspace (platform administrators enter **Platform**).

Use **Help** in the top bar for an optional guided orientation. Use **Manual** to open this guide.

Credentials are issued by your hospital administrator. Do not share passwords or MFA codes.

---

## 3. Navigation

| Menu | Audience | Purpose |
|------|----------|---------|
| Clinical | All hospital staff | Clinical and operational modules |
| Manual | All hospital staff | User guide |
| Staff | Hospital administrator | Invite and manage staff access |
| Masters | Hospital administrator | Formulary, equipment, tests, diagnoses, and prices |
| Settings | Hospital administrator | Facility settings and billing tariffs |
| Help | All users | Guided orientation |
| Platform | Platform administrator | Hospital provisioning and audit |
| Sign out | All users | End session securely |

Where multiple facilities are available, use the hospital selector in the top bar.

---

## 4. Standard patient flow

**Appointment → Check-in → Doctor New Visit → Laboratory → Billing → Discharge**

Walk-in registration remains available without an appointment. The **Patient journey** controls display only the modules permitted for your role.

---

## 5. Clinical modules

### 5.1 Appointments

Open **Appointments** (Patient Access group). Tabs:

| Tab | What it is for |
|-----|----------------|
| **Day board** | One column per doctor with today's sessions, capacity bars and appointment cards. Actions: **Arrive** (billing, vitals, doctor queue), **Reschedule**, **Cancel** (reason required), **No-show**. Switch to **List** for a table view. |
| **Week** | One doctor's week: sessions, booked/capacity and bookings per day. Click a day to open its board. |
| **Availability** | Weekly OPD sessions, leave and blocked time for each doctor (doctors see **My availability**). |
| **Online requests** | Bookings made on the public booking page, waiting for confirmation. |
| **Follow-ups** | Follow-up dates set by doctors that have no booking yet — click **Book**. |
| **Insights** | Bookings, utilisation, no-show rate, online and walk-in share per doctor. |
| **Settings** | Booking rules, online booking, reminders and WhatsApp/SMS (administrators); message log (front office). |

**Booking an appointment**

1. Click **Book appointment** (or **Choose doctor & slot** on the Front Desk).  
2. Find the patient by name, UHID or mobile — or register a new one with name, mobile, gender and date of birth.  
3. Choose the department and doctor. **Earliest available** lists the first free slot for every doctor in the department.  
4. Pick a date (each day shows how many slots are free; *Off* = leave or holiday) and a slot. Token sessions show the next token number and the expected time.  
5. Add the visit type, how it was booked and the reason, then **Confirm booking**.

If someone else takes the slot first, the system refuses the booking and offers the next free times. A full slot can be booked as an **overbook** by front office after confirming. A patient cannot be booked twice with the same doctor on the same day.

**Walk-ins** (Front Desk → Walk-in OPD) take the current or next free slot or token automatically. If the doctor is fully booked, the walk-in is still accepted and marked *Overbook*.

**On the day**, use **Arrive** to start Patient Arrival (fees, vitals, doctor queue). Bookings still *Booked* after the day ends become **No-show** automatically.

### 5.1a Doctor availability and leave

Under **Appointments → Availability**:

- **Add session** — days of the week, start/end time, room, and the booking type:  
  - **Time slots** — patients pick an exact time. Slot length is configurable (5, 10, 15, 20, 30, 45, 60 or any custom minutes), with patients per slot for parallel consults.  
  - **Token queue** — patients get token #1, #2… with an estimated time, up to the tokens-per-session limit.  
- **Walk-in reserve** holds part of each session back from advance booking.  
- **Online booking** can be switched off per session, or limited with an online quota.  
- **Valid from / until** handles temporary timings; **Duplicate** copies a session to other days.  
- **Leave / block** — full days off, or part of a day (e.g. surgery 11:00–13:00). **Check affected bookings** shows who is booked; after saving you can **Move to doctor** (same time) or **Cancel selected** in one step.  
- **Hospital holidays** (administrators) close OPD for every doctor.  
- **Preview slots** shows exactly what the booking desk sees.

Doctors manage their own sessions and leave. Reception can add leave for any doctor. Administrators manage everything.

### 5.1b Online booking and patient messages

When an administrator turns on **Settings → Online booking**, patients can book at `https://<your-domain>/book/<HOSPITAL-CODE>` (the exact link is shown in Settings and on the Online requests tab). Patients choose a doctor, a free slot and enter their details. They receive a reference number and can check or cancel the booking under **My booking**.

Online requests hold their slot until front office **confirms** them (linking to an existing patient with the same mobile, or registering a new one) or **declines** them. Requests whose time passes expire automatically.

**Reminders & messages** sends booking confirmations, reminders (e.g. 24 h and 2 h before), reschedule and cancellation notices by WhatsApp and/or SMS. Until a provider is connected under **WhatsApp & SMS**, messages are recorded in the **Message log** as *Skipped*, so nothing is lost. When you connect a provider, map the approved WhatsApp templates / DLT SMS template ids for each message type, then use **Send test**. Mobile OTP verification for online booking becomes available once a provider is connected.

### 5.2 Registration (walk-in / IPD)

1. Open **OPD/IPD Registration**.  
2. Capture demographics, or retrieve ABHA details where available.  
3. Save the record to generate a **UHID**.  
4. Create an **OPD** encounter (walk-in queue) or **IPD** admission (assign a vacant bed).

Use Indian mobile format (`+91…`) and record ABHA ID / ABHA number when provided by the patient.

### 5.3 Ward bed care chart

Bed statuses:

- **VACANT** — available for admission  
- **OCCUPIED** — click to open the **Bed Care Chart** for that admission  
- **PENDING_CLEANING** — click to confirm housekeeping and return the bed to vacant  

On an occupied bed chart you can:

1. Review the **clinical timeline** (doctor visits, vitals, labs, meds given, notes).  
2. **Medications** — give / hold / refuse doctor Rx lines; add bedside PRN / one-off medicines.  
3. **Care** — record vitals, view lab reports, log clinician visits, nursing notes, and treatments.  
4. **Diet** — assign a diet from the admin catalogue and log meals (Given / Refused / NPO).  
5. **Visitors** — check visitors in and out.  

Hospital admins maintain diet types under **Masters → Ward diet catalogue**.

Mark beds vacant only after housekeeping is complete.

### 5.4 Doctor New Visit

1. Open the waiting queue and select a patient (status becomes In Consult).  
2. Record optional vital signs (hospital admins can disable vitals under Settings).  
3. Capture complaints, ICD diagnosis, clinical notes, and follow-up date.  
4. Add diet advice, OPD services, and investigations.  
5. **Sign & complete visit** — persists the clinical record and updates the encounter bill.

### 5.4 Pathology / LIS

1. Open the laboratory desk.  
2. Accept the sample (cancellation is restricted after acceptance).  
3. Enter and verify results for clinical release.  
4. Cancellation is permitted only while the order remains in **ORDERED** status.

### 5.5 Hospital Store

1. Open **Hospital Store** from Ancillary modules and select the stock location (Central, Pharmacy, Linen, a ward pantry, or All locations). Summary tiles show stock value, low / out-of-stock items, expiring and expired batches, and pending requisitions.  
2. **Receive (GRN)** — scan the supplier bill (photo or PDF) to prefill vendor, invoice, items, batch, expiry, rates and GST, or scan item barcodes / add lines by hand. Review, then **Receive stock**. Duplicate invoices and already-expired batches are rejected; the original bill is archived with the GRN. Bill scanning needs the Gemini AI service to be active.  
3. **Issue** — search the patient (name, UHID, phone, bed), scan or search items, and issue. Stock is taken earliest-expiry first and expired batches are never issued; chargeable items sync to the encounter bill.  
4. **Transfer** — move stock between locations; batch numbers and expiry move with it.  
5. **Requisitions** — approve and issue requisitions raised from Bed Board.  
6. **Expiry** — expired and soon-to-expire batches (30–365 days); hospital admins can write off expired stock.  
7. **Items & vendors** — maintain barcodes, HSN, GST, MRP, patient price, reorder and max levels, and supplier details.  
8. **Ledger** — complete movement history with filters; every list exports to CSV.  
9. USB / Bluetooth barcode scanners work in any scan box; the **Camera** button scans EAN, Code-128, GS1 DataMatrix and QR codes.

### 5.6 Billing and discharge

1. Open the **Billing** tab and select a patient. Clinical charges sync into the linked GST billing SaaS as a draft tax invoice (UHID → party, encounter → invoice).
2. Use **Open billing workspace** (embedded) or the full billing app to collect Cash / UPI / Card and print the tax invoice.
3. Open the **Discharge** tab. **Normal / Referred / DAMA / LAMA** require cleared dues (mirrored from billing). **Death** discharge may proceed under hospital policy.

Hospital admins connect billing under **Settings → GST Billing SaaS** (Client ID, API key, webhook/SSO secret from billing Integrations → IndHMS hospital bridge).

System messages use standard severity levels: Success, Information, Attention, and Action required.

### 5.7 ABHA / ABDM

ABHA capture and consent workflows are available at registration and in the ABHA module. Live ABDM network integration is configured per hospital when authorised credentials are in place.

---

## 6. Hospital configuration (administrators)

### 6.1 Masters

**Masters** maintains the hospital catalogue:

| Type | Used by |
|------|---------|
| Medicine | Ward PRN medicines, store, billing |
| Equipment / consumable | Store, billing |
| Store consumable | Store stock, Bed Board issue, requisition, billing |
| Store linen | Linen stock and issue (optional chargeable) |
| Laboratory / radiology test | Orders, LIS, billing |
| Diagnosis (ICD) | Clinical documentation |

For each item, define a unique code, display name, clinical defaults (where applicable), and **price in INR**.

### 6.2 Billing tariffs

**Settings → Billing tariffs** defines facility-level rates, including:

- Fallback prices for medicines, equipment, and investigations  
- Bed-day rates by ward type (General, ICU, Emergency, OT recovery)

Catalogue item prices take precedence over fallback tariffs when specified.

### 6.3 Staff access

**Staff** allows administrators to invite users by role, and to disable access when employment ends.

Available roles: reception, doctor, nurse, lab, billing, pharmacy, store, hospital_admin.

---

## 7. Role summary

| Role | Primary responsibilities |
|------|--------------------------|
| Reception | Registration, appointments, online requests, doctor leave, admission, wards, billing enquiry, ABHA |
| Doctor | Clinical notes, investigations, own OPD schedule and leave |
| Nurse | Ward operations, vitals desk, laboratory support, store support |
| Lab | Sample acceptance, results, cancellation rules |
| Pharmacy | Hospital Store stock operations |
| Store | Store stock operations and bedside issue tracking |
| Billing | GST billing workspace; discharge clearance on Discharge tab |
| Hospital administrator | Clinical oversight, Staff, Masters, Settings |
| Platform administrator | Multi-hospital provisioning and audit |

---

## 8. Security

- Use only credentials issued by your administrator.  
- Complete MFA where enforced.  
- Sign out at the end of each shift.  
- Do not share passwords, MFA codes, or session access.  
- Report suspected unauthorised access to your administrator immediately.

---

## 9. Operational guidance

| Situation | Recommended action |
|-----------|--------------------|
| Workspace does not load | Refresh the browser and confirm an active session |
| Module not visible | Request role review from the hospital administrator |
| Discharge declined | Clear outstanding dues at Billing (except death discharge under policy) |
| Formulary search empty | Confirm catalogue entries in Masters |
| Laboratory cancel declined | Order already accepted — cancellation is restricted by policy |
| Incorrect facility data | Confirm the selected hospital in the top bar |

---

## 10. Support

- Clinical and access support: your hospital IndHMS administrator  
- Platform hosting: Indian Software Services  
- In-application guide: **Manual**

---

*IndHMS · Indian Software Services · Confidential — for authorised hospital use*
