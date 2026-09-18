# IndHMS User Manual  
**Indian Hospital Management System**

Portal: https://indhms.indiansoftwareservices.com

---

## 1. Overview

IndHMS supports end-to-end hospital operations for Indian healthcare facilities:

- Patient registration with **UHID** and **ABHA** linkage  
- OPD and IPD admission with ward bed management  
- Clinical documentation, investigations, and prescriptions  
- Pharmacy dispensing  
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

**Appointment → Check-in → Doctor New Visit → Pharmacy / Laboratory → Billing → Discharge**

Walk-in registration remains available without an appointment. The **Patient journey** controls display only the modules permitted for your role.

---

## 5. Clinical modules

### 5.1 Appointments

1. Open **Appointments**.  
2. Select a registered patient, optional doctor, date/time, and reason.  
3. Mark **Arrived** when the patient reaches the hospital.  
4. **Check in** to create an OPD encounter and place the patient on the doctor waiting queue.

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

1. Review the **clinical timeline** (doctor visits, prescriptions, vitals, labs, meds given, notes).  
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
4. Prescribe medicines with quantity, meal timing, and schedule toggles; add OPD services and investigations.  
5. **Sign & complete visit** — persists the clinical record, routes prescriptions to Pharmacy, and updates the encounter bill.

### 5.4 Pathology / LIS

1. Open the laboratory desk.  
2. Accept the sample (cancellation is restricted after acceptance).  
3. Enter and verify results for clinical release.  
4. Cancellation is permitted only while the order remains in **ORDERED** status.

### 5.5 Pharmacy

1. Open **Pharmacy** and review the pending queue.  
2. Verify medicines and consumables against the signed prescription.  
3. **Dispense** when issued to the patient or authorised attendant.  
4. Download or print the **prescription PDF** for the patient file.

### 5.5b Hospital Store

1. Open **Hospital Store** from Ancillary modules.  
2. Select the stock location (Central, Pharmacy, Linen, or ward pantry).  
3. Use **Issue to patient** for bedside supplies (bandage, bed sheet, swab, etc.) linked to encounter billing.  
4. Use **Quick GRN** to receive inventory from vendors and increase on-hand stock.  
5. Monitor low-stock alerts and create requisitions from Bed Board when ward stock is not available.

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
| Medicine | Prescriptions, pharmacy, billing |
| Equipment / consumable | Prescriptions, pharmacy, billing |
| Store consumable | Store stock, Bed Board issue, requisition, billing |
| Store linen | Linen stock and issue (optional chargeable) |
| Laboratory / radiology test | Orders, LIS, billing |
| Diagnosis (ICD) | Clinical documentation |

For each item, define a unique code, display name, clinical defaults (where applicable), and **price in INR**.

### 6.2 Billing tariffs

**Settings → Billing tariffs** defines facility-level rates, including:

- Fallback prices for medicines, equipment, and investigations  
- Prescription base fee  
- Bed-day rates by ward type (General, ICU, Emergency, OT recovery)

Catalogue item prices take precedence over fallback tariffs when specified.

### 6.3 Staff access

**Staff** allows administrators to invite users by role, and to disable access when employment ends.

Available roles: reception, doctor, nurse, lab, billing, pharmacy, store, hospital_admin.

---

## 7. Role summary

| Role | Primary responsibilities |
|------|--------------------------|
| Reception | Registration, admission, wards, billing enquiry, ABHA |
| Doctor | Clinical notes, prescriptions, investigations |
| Nurse | Ward operations, vitals desk, laboratory support, pharmacy support |
| Lab | Sample acceptance, results, cancellation rules |
| Pharmacy | Dispensing and prescription documentation |
| Store | Store stock operations and bedside issue tracking |
| Billing | GST billing workspace; discharge clearance on Discharge tab |
| Hospital administrator | Clinical oversight, Staff, Masters, Settings |
| Platform administrator | Multi-hospital provisioning and audit |

---

## 8. Prescription document

The system-generated prescription PDF includes:

- Hospital identity and licence details  
- Patient identity (UHID, demographics, ABHA where recorded)  
- Prescribing clinician, encounter type, date and time  
- Medicines and items with route, frequency, and duration  
- Clinical notes and signature block  

Retain the PDF with the medical record as required by hospital policy.

---

## 9. Security

- Use only credentials issued by your administrator.  
- Complete MFA where enforced.  
- Sign out at the end of each shift.  
- Do not share passwords, MFA codes, or session access.  
- Report suspected unauthorised access to your administrator immediately.

---

## 10. Operational guidance

| Situation | Recommended action |
|-----------|--------------------|
| Workspace does not load | Refresh the browser and confirm an active session |
| Module not visible | Request role review from the hospital administrator |
| Discharge declined | Clear outstanding dues at Billing (except death discharge under policy) |
| Formulary search empty | Confirm catalogue entries in Masters |
| Pharmacy queue empty | Confirm the prescription has been signed and released |
| Prescription PDF unavailable | Allow downloads in the browser, then retry from Doctor Station or Pharmacy |
| Laboratory cancel declined | Order already accepted — cancellation is restricted by policy |
| Incorrect facility data | Confirm the selected hospital in the top bar |

---

## 11. Support

- Clinical and access support: your hospital IndHMS administrator  
- Platform hosting: Indian Software Services  
- In-application guide: **Manual**

---

*IndHMS · Indian Software Services · Confidential — for authorised hospital use*
