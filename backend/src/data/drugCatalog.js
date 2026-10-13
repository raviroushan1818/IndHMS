/**
 * Extended OPD formulary for e-prescribing (merged into MASTER_DRUGS).
 * class   — therapeutic class, used for allergy / duplicate-therapy / interaction checks
 * schedule — Indian Drugs & Cosmetics Rules schedule (H, H1, X) or OTC
 * mgPerKg / maxMgPerDay — pediatric dose helper (per dose, mg/kg) and adult daily cap
 */

// [id, name, generic, form, strength, route, frequency, days, unit, class, schedule, price, extra]
const ROWS = [
  // Analgesic / antipyretic / NSAID
  ['pcm-500', 'Paracetamol 500mg Tab', 'Paracetamol', 'TAB', '500 mg', 'Oral', 'TDS', 3, 'Tab', 'ANALGESIC_PARACETAMOL', 'OTC', 2, { mgPerKg: 15, maxMgPerDay: 4000, mg: 500 }],
  ['pcm-syp-250', 'Paracetamol Syrup 250mg/5ml', 'Paracetamol', 'SYP', '250 mg/5 ml', 'Oral', 'TDS', 3, 'ml', 'ANALGESIC_PARACETAMOL', 'OTC', 45, { mgPerKg: 15, mgPerMl: 50 }],
  ['pcm-drops-100', 'Paracetamol Drops 100mg/ml', 'Paracetamol', 'DROPS', '100 mg/ml', 'Oral', 'TDS', 3, 'ml', 'ANALGESIC_PARACETAMOL', 'OTC', 40, { mgPerKg: 15, mgPerMl: 100 }],
  ['ibu-400', 'Ibuprofen 400mg Tab', 'Ibuprofen', 'TAB', '400 mg', 'Oral', 'TDS', 3, 'Tab', 'NSAID', 'H', 3, { maxMgPerDay: 2400, mg: 400 }],
  ['ibu-syp-100', 'Ibuprofen Syrup 100mg/5ml', 'Ibuprofen', 'SYP', '100 mg/5 ml', 'Oral', 'TDS', 3, 'ml', 'NSAID', 'H', 50, { mgPerKg: 10, mgPerMl: 20 }],
  ['diclo-50', 'Diclofenac 50mg Tab', 'Diclofenac Sodium', 'TAB', '50 mg', 'Oral', 'BD', 3, 'Tab', 'NSAID', 'H', 2],
  ['aceclo-pcm', 'Aceclofenac 100mg + Paracetamol 325mg Tab', 'Aceclofenac + Paracetamol', 'TAB', '100/325 mg', 'Oral', 'BD', 3, 'Tab', 'NSAID', 'H', 5],
  ['etori-90', 'Etoricoxib 90mg Tab', 'Etoricoxib', 'TAB', '90 mg', 'Oral', 'OD', 5, 'Tab', 'NSAID', 'H', 12],
  ['tramadol-50', 'Tramadol 50mg Cap', 'Tramadol', 'CAP', '50 mg', 'Oral', 'BD', 3, 'Cap', 'OPIOID', 'H1', 8],
  ['mefenamic-500', 'Mefenamic Acid 500mg Tab', 'Mefenamic Acid', 'TAB', '500 mg', 'Oral', 'TDS', 3, 'Tab', 'NSAID', 'H', 4],
  ['drotaverine-80', 'Drotaverine 80mg Tab', 'Drotaverine', 'TAB', '80 mg', 'Oral', 'TDS', 3, 'Tab', 'ANTISPASMODIC', 'H', 7],
  ['dicyclomine-20', 'Dicyclomine 20mg Tab', 'Dicyclomine', 'TAB', '20 mg', 'Oral', 'TDS', 3, 'Tab', 'ANTISPASMODIC', 'H', 3],

  // Antibiotics
  ['amox-250-syp', 'Amoxicillin Syrup 250mg/5ml', 'Amoxicillin', 'SYP', '250 mg/5 ml', 'Oral', 'TDS', 5, 'ml', 'PENICILLIN', 'H', 60, { mgPerKg: 15, mgPerMl: 50 }],
  ['amox-clav-625', 'Amoxicillin 500mg + Clavulanic Acid 125mg Tab', 'Amoxicillin + Clavulanate', 'TAB', '625 mg', 'Oral', 'BD', 5, 'Tab', 'PENICILLIN', 'H', 20],
  ['amox-clav-syp', 'Amoxicillin + Clavulanate Syrup 228.5mg/5ml', 'Amoxicillin + Clavulanate', 'SYP', '228.5 mg/5 ml', 'Oral', 'BD', 5, 'ml', 'PENICILLIN', 'H', 110, { mgPerKg: 22.5, mgPerMl: 40 }],
  ['azithro-250', 'Azithromycin 250mg Tab', 'Azithromycin', 'TAB', '250 mg', 'Oral', 'OD', 5, 'Tab', 'MACROLIDE', 'H', 12],
  ['azithro-syp-200', 'Azithromycin Syrup 200mg/5ml', 'Azithromycin', 'SYP', '200 mg/5 ml', 'Oral', 'OD', 3, 'ml', 'MACROLIDE', 'H', 75, { mgPerKg: 10, mgPerMl: 40 }],
  ['clarithro-500', 'Clarithromycin 500mg Tab', 'Clarithromycin', 'TAB', '500 mg', 'Oral', 'BD', 7, 'Tab', 'MACROLIDE', 'H', 35],
  ['cefixime-200', 'Cefixime 200mg Tab', 'Cefixime', 'TAB', '200 mg', 'Oral', 'BD', 5, 'Tab', 'CEPHALOSPORIN', 'H', 11],
  ['cefixime-syp-100', 'Cefixime Syrup 100mg/5ml', 'Cefixime', 'SYP', '100 mg/5 ml', 'Oral', 'BD', 5, 'ml', 'CEPHALOSPORIN', 'H', 70, { mgPerKg: 4, mgPerMl: 20 }],
  ['cefuroxime-500', 'Cefuroxime 500mg Tab', 'Cefuroxime Axetil', 'TAB', '500 mg', 'Oral', 'BD', 5, 'Tab', 'CEPHALOSPORIN', 'H', 40],
  ['cefpodoxime-200', 'Cefpodoxime 200mg Tab', 'Cefpodoxime', 'TAB', '200 mg', 'Oral', 'BD', 5, 'Tab', 'CEPHALOSPORIN', 'H', 25],
  ['cipro-500', 'Ciprofloxacin 500mg Tab', 'Ciprofloxacin', 'TAB', '500 mg', 'Oral', 'BD', 5, 'Tab', 'FLUOROQUINOLONE', 'H', 5],
  ['levo-500', 'Levofloxacin 500mg Tab', 'Levofloxacin', 'TAB', '500 mg', 'Oral', 'OD', 5, 'Tab', 'FLUOROQUINOLONE', 'H', 8],
  ['oflox-oz', 'Ofloxacin 200mg + Ornidazole 500mg Tab', 'Ofloxacin + Ornidazole', 'TAB', '200/500 mg', 'Oral', 'BD', 5, 'Tab', 'FLUOROQUINOLONE', 'H', 9],
  ['doxy-100', 'Doxycycline 100mg Cap', 'Doxycycline', 'CAP', '100 mg', 'Oral', 'BD', 7, 'Cap', 'TETRACYCLINE', 'H', 4],
  ['metro-400', 'Metronidazole 400mg Tab', 'Metronidazole', 'TAB', '400 mg', 'Oral', 'TDS', 5, 'Tab', 'NITROIMIDAZOLE', 'H', 2],
  ['nitrofur-100', 'Nitrofurantoin 100mg Cap', 'Nitrofurantoin', 'CAP', '100 mg', 'Oral', 'BD', 5, 'Cap', 'URINARY_ANTISEPTIC', 'H', 9],
  ['cotrimox-ds', 'Cotrimoxazole DS Tab', 'Sulfamethoxazole + Trimethoprim', 'TAB', '800/160 mg', 'Oral', 'BD', 5, 'Tab', 'SULFONAMIDE', 'H', 3],
  ['linezolid-600', 'Linezolid 600mg Tab', 'Linezolid', 'TAB', '600 mg', 'Oral', 'BD', 5, 'Tab', 'OXAZOLIDINONE', 'H1', 45],

  // Antifungal / antiviral / antiparasitic
  ['fluconazole-150', 'Fluconazole 150mg Tab', 'Fluconazole', 'TAB', '150 mg', 'Oral', 'STAT', 1, 'Tab', 'AZOLE_ANTIFUNGAL', 'H', 12],
  ['itraconazole-200', 'Itraconazole 200mg Cap', 'Itraconazole', 'CAP', '200 mg', 'Oral', 'OD', 14, 'Cap', 'AZOLE_ANTIFUNGAL', 'H', 40],
  ['acyclovir-400', 'Acyclovir 400mg Tab', 'Acyclovir', 'TAB', '400 mg', 'Oral', '5 times', 5, 'Tab', 'ANTIVIRAL', 'H', 10],
  ['albendazole-400', 'Albendazole 400mg Tab', 'Albendazole', 'TAB', '400 mg', 'Oral', 'STAT', 1, 'Tab', 'ANTHELMINTIC', 'OTC', 10],
  ['ivermectin-12', 'Ivermectin 12mg Tab', 'Ivermectin', 'TAB', '12 mg', 'Oral', 'STAT', 1, 'Tab', 'ANTHELMINTIC', 'H', 20],
  ['hcq-200', 'Hydroxychloroquine 200mg Tab', 'Hydroxychloroquine', 'TAB', '200 mg', 'Oral', 'BD', 30, 'Tab', 'DMARD', 'H', 8],

  // GI
  ['panto-40', 'Pantoprazole 40mg Tab', 'Pantoprazole', 'TAB', '40 mg', 'Oral', 'OD', 7, 'Tab', 'PPI', 'H', 8],
  ['rabe-20', 'Rabeprazole 20mg Tab', 'Rabeprazole', 'TAB', '20 mg', 'Oral', 'OD', 7, 'Tab', 'PPI', 'H', 7],
  ['omez-20', 'Omeprazole 20mg Cap', 'Omeprazole', 'CAP', '20 mg', 'Oral', 'OD', 7, 'Cap', 'PPI', 'H', 4],
  ['esome-40', 'Esomeprazole 40mg Tab', 'Esomeprazole', 'TAB', '40 mg', 'Oral', 'OD', 7, 'Tab', 'PPI', 'H', 10],
  ['panto-dsr', 'Pantoprazole 40mg + Domperidone 30mg SR Cap', 'Pantoprazole + Domperidone', 'CAP', '40/30 mg', 'Oral', 'OD', 7, 'Cap', 'PPI', 'H', 11],
  ['famotidine-20', 'Famotidine 20mg Tab', 'Famotidine', 'TAB', '20 mg', 'Oral', 'BD', 7, 'Tab', 'H2_BLOCKER', 'H', 2],
  ['ondan-4-md', 'Ondansetron 4mg MD Tab', 'Ondansetron', 'TAB', '4 mg', 'Oral', 'TDS', 3, 'Tab', 'ANTIEMETIC', 'H', 6],
  ['ondan-syp', 'Ondansetron Syrup 2mg/5ml', 'Ondansetron', 'SYP', '2 mg/5 ml', 'Oral', 'TDS', 2, 'ml', 'ANTIEMETIC', 'H', 40, { mgPerKg: 0.15, mgPerMl: 0.4 }],
  ['domperidone-10', 'Domperidone 10mg Tab', 'Domperidone', 'TAB', '10 mg', 'Oral', 'TDS', 3, 'Tab', 'PROKINETIC', 'H', 2],
  ['lactulose-syp', 'Lactulose Syrup 10g/15ml', 'Lactulose', 'SYP', '10 g/15 ml', 'Oral', 'HS', 7, 'ml', 'LAXATIVE', 'OTC', 160],
  ['isabgol', 'Psyllium Husk (Isabgol) Powder', 'Ispaghula Husk', 'POWDER', '3.5 g', 'Oral', 'HS', 14, 'Sachet', 'LAXATIVE', 'OTC', 8],
  ['racecadotril-100', 'Racecadotril 100mg Cap', 'Racecadotril', 'CAP', '100 mg', 'Oral', 'TDS', 3, 'Cap', 'ANTIDIARRHOEAL', 'H', 12],
  ['zinc-20', 'Zinc Sulphate 20mg Dispersible Tab', 'Zinc Sulphate', 'TAB', '20 mg', 'Oral', 'OD', 14, 'Tab', 'SUPPLEMENT', 'OTC', 2],
  ['probiotic', 'Probiotic (Saccharomyces boulardii) Sachet', 'Saccharomyces boulardii', 'SACHET', '250 mg', 'Oral', 'BD', 5, 'Sachet', 'PROBIOTIC', 'OTC', 20],
  ['sucralfate-syp', 'Sucralfate Suspension 1g/10ml', 'Sucralfate', 'SUSP', '1 g/10 ml', 'Oral', 'TDS', 7, 'ml', 'MUCOSAL_PROTECTANT', 'H', 150],
  ['antacid-gel', 'Antacid Gel (Mg/Al hydroxide + Simethicone)', 'Magaldrate + Simethicone', 'SUSP', '10 ml', 'Oral', 'TDS', 5, 'ml', 'ANTACID', 'OTC', 110],

  // Respiratory / allergy
  ['cetirizine-10', 'Cetirizine 10mg Tab', 'Cetirizine', 'TAB', '10 mg', 'Oral', 'HS', 5, 'Tab', 'ANTIHISTAMINE', 'OTC', 2],
  ['levocet-5', 'Levocetirizine 5mg Tab', 'Levocetirizine', 'TAB', '5 mg', 'Oral', 'HS', 5, 'Tab', 'ANTIHISTAMINE', 'H', 3],
  ['fexo-120', 'Fexofenadine 120mg Tab', 'Fexofenadine', 'TAB', '120 mg', 'Oral', 'OD', 5, 'Tab', 'ANTIHISTAMINE', 'H', 12],
  ['montelukast-levocet', 'Montelukast 10mg + Levocetirizine 5mg Tab', 'Montelukast + Levocetirizine', 'TAB', '10/5 mg', 'Oral', 'HS', 7, 'Tab', 'LEUKOTRIENE_ANTAGONIST', 'H', 12],
  ['chlorphen-syp', 'Chlorpheniramine + Phenylephrine Syrup', 'Chlorpheniramine + Phenylephrine', 'SYP', '5 ml', 'Oral', 'TDS', 5, 'ml', 'ANTIHISTAMINE', 'H', 60],
  ['ambroxol-syp', 'Ambroxol Syrup 15mg/5ml', 'Ambroxol', 'SYP', '15 mg/5 ml', 'Oral', 'TDS', 5, 'ml', 'MUCOLYTIC', 'H', 55],
  ['dextromethorphan-syp', 'Dextromethorphan Cough Syrup', 'Dextromethorphan + Chlorpheniramine', 'SYP', '10 ml', 'Oral', 'TDS', 5, 'ml', 'ANTITUSSIVE', 'H', 95],
  ['salbutamol-inh', 'Salbutamol 100mcg Inhaler', 'Salbutamol', 'INHALER', '100 mcg/puff', 'Inhalation', 'SOS', 30, 'Puff', 'BRONCHODILATOR', 'H', 160],
  ['budeso-formo-inh', 'Budesonide 200mcg + Formoterol 6mcg Inhaler', 'Budesonide + Formoterol', 'INHALER', '200/6 mcg', 'Inhalation', 'BD', 30, 'Puff', 'INHALED_STEROID', 'H', 450],
  ['levosalb-neb', 'Levosalbutamol Respules 0.63mg', 'Levosalbutamol', 'RESPULE', '0.63 mg/2.5 ml', 'Nebulisation', 'TDS', 3, 'Respule', 'BRONCHODILATOR', 'H', 15],
  ['budeso-neb', 'Budesonide Respules 0.5mg', 'Budesonide', 'RESPULE', '0.5 mg/2 ml', 'Nebulisation', 'BD', 3, 'Respule', 'INHALED_STEROID', 'H', 25],
  ['nasal-saline', 'Saline Nasal Drops 0.65%', 'Sodium Chloride', 'DROPS', '0.65%', 'Nasal', 'TDS', 5, 'Drops', 'NASAL', 'OTC', 45],
  ['oxymeta-nasal', 'Oxymetazoline 0.05% Nasal Spray', 'Oxymetazoline', 'SPRAY', '0.05%', 'Nasal', 'BD', 3, 'Spray', 'DECONGESTANT', 'H', 90],
  ['fluticasone-nasal', 'Fluticasone 50mcg Nasal Spray', 'Fluticasone Propionate', 'SPRAY', '50 mcg', 'Nasal', 'BD', 14, 'Spray', 'INHALED_STEROID', 'H', 250],

  // Cardio / metabolic
  ['amlo-5', 'Amlodipine 5mg Tab', 'Amlodipine', 'TAB', '5 mg', 'Oral', 'OD', 30, 'Tab', 'CCB', 'H', 3],
  ['telmi-40', 'Telmisartan 40mg Tab', 'Telmisartan', 'TAB', '40 mg', 'Oral', 'OD', 30, 'Tab', 'ARB', 'H', 5],
  ['losartan-50', 'Losartan 50mg Tab', 'Losartan', 'TAB', '50 mg', 'Oral', 'OD', 30, 'Tab', 'ARB', 'H', 4],
  ['enalapril-5', 'Enalapril 5mg Tab', 'Enalapril', 'TAB', '5 mg', 'Oral', 'BD', 30, 'Tab', 'ACE_INHIBITOR', 'H', 2],
  ['ramipril-5', 'Ramipril 5mg Cap', 'Ramipril', 'CAP', '5 mg', 'Oral', 'OD', 30, 'Cap', 'ACE_INHIBITOR', 'H', 6],
  ['metoprolol-25', 'Metoprolol Succinate 25mg ER Tab', 'Metoprolol', 'TAB', '25 mg', 'Oral', 'OD', 30, 'Tab', 'BETA_BLOCKER', 'H', 4],
  ['atenolol-50', 'Atenolol 50mg Tab', 'Atenolol', 'TAB', '50 mg', 'Oral', 'OD', 30, 'Tab', 'BETA_BLOCKER', 'H', 2],
  ['hctz-12', 'Hydrochlorothiazide 12.5mg Tab', 'Hydrochlorothiazide', 'TAB', '12.5 mg', 'Oral', 'OD', 30, 'Tab', 'THIAZIDE', 'H', 2],
  ['furosemide-40', 'Furosemide 40mg Tab', 'Furosemide', 'TAB', '40 mg', 'Oral', 'OD', 7, 'Tab', 'LOOP_DIURETIC', 'H', 1],
  ['spironolactone-25', 'Spironolactone 25mg Tab', 'Spironolactone', 'TAB', '25 mg', 'Oral', 'OD', 30, 'Tab', 'K_SPARING_DIURETIC', 'H', 3],
  ['atorva-10', 'Atorvastatin 10mg Tab', 'Atorvastatin', 'TAB', '10 mg', 'Oral', 'HS', 30, 'Tab', 'STATIN', 'H', 5],
  ['rosuva-10', 'Rosuvastatin 10mg Tab', 'Rosuvastatin', 'TAB', '10 mg', 'Oral', 'HS', 30, 'Tab', 'STATIN', 'H', 9],
  ['clopidogrel-75', 'Clopidogrel 75mg Tab', 'Clopidogrel', 'TAB', '75 mg', 'Oral', 'OD', 30, 'Tab', 'ANTIPLATELET', 'H', 5],
  ['ecosprin-75', 'Aspirin 75mg Tab', 'Acetylsalicylic Acid', 'TAB', '75 mg', 'Oral', 'OD', 30, 'Tab', 'ANTIPLATELET', 'OTC', 1],
  ['warfarin-5', 'Warfarin 5mg Tab', 'Warfarin', 'TAB', '5 mg', 'Oral', 'OD', 30, 'Tab', 'ANTICOAGULANT', 'H', 3],
  ['apixaban-5', 'Apixaban 5mg Tab', 'Apixaban', 'TAB', '5 mg', 'Oral', 'BD', 30, 'Tab', 'ANTICOAGULANT', 'H', 40],
  ['isosorbide-5', 'Isosorbide Dinitrate 5mg SL Tab', 'Isosorbide Dinitrate', 'TAB', '5 mg', 'Sublingual', 'SOS', 30, 'Tab', 'NITRATE', 'H', 1],
  ['metformin-1000', 'Metformin 1000mg SR Tab', 'Metformin', 'TAB', '1000 mg', 'Oral', 'OD', 30, 'Tab', 'BIGUANIDE', 'H', 5],
  ['glimepiride-1', 'Glimepiride 1mg Tab', 'Glimepiride', 'TAB', '1 mg', 'Oral', 'OD', 30, 'Tab', 'SULFONYLUREA', 'H', 4],
  ['glime-met', 'Glimepiride 1mg + Metformin 500mg Tab', 'Glimepiride + Metformin', 'TAB', '1/500 mg', 'Oral', 'BD', 30, 'Tab', 'SULFONYLUREA', 'H', 6],
  ['sitagliptin-100', 'Sitagliptin 100mg Tab', 'Sitagliptin', 'TAB', '100 mg', 'Oral', 'OD', 30, 'Tab', 'DPP4_INHIBITOR', 'H', 25],
  ['vilda-met', 'Vildagliptin 50mg + Metformin 500mg Tab', 'Vildagliptin + Metformin', 'TAB', '50/500 mg', 'Oral', 'BD', 30, 'Tab', 'DPP4_INHIBITOR', 'H', 15],
  ['dapagliflozin-10', 'Dapagliflozin 10mg Tab', 'Dapagliflozin', 'TAB', '10 mg', 'Oral', 'OD', 30, 'Tab', 'SGLT2_INHIBITOR', 'H', 20],
  ['thyroxine-50', 'Levothyroxine 50mcg Tab', 'Levothyroxine', 'TAB', '50 mcg', 'Oral', 'OD', 30, 'Tab', 'THYROID', 'H', 2],

  // Steroids
  ['pred-10', 'Prednisolone 10mg Tab', 'Prednisolone', 'TAB', '10 mg', 'Oral', 'OD', 5, 'Tab', 'CORTICOSTEROID', 'H', 2],
  ['deflazacort-6', 'Deflazacort 6mg Tab', 'Deflazacort', 'TAB', '6 mg', 'Oral', 'OD', 5, 'Tab', 'CORTICOSTEROID', 'H', 8],
  ['dexa-inj', 'Inj. Dexamethasone 4mg/ml', 'Dexamethasone', 'INJ', '4 mg/ml', 'IM', 'STAT', 1, 'Amp', 'CORTICOSTEROID', 'H', 12],

  // Neuro / psych
  ['amitriptyline-10', 'Amitriptyline 10mg Tab', 'Amitriptyline', 'TAB', '10 mg', 'Oral', 'HS', 30, 'Tab', 'TCA', 'H', 2],
  ['escitalopram-10', 'Escitalopram 10mg Tab', 'Escitalopram', 'TAB', '10 mg', 'Oral', 'OD', 30, 'Tab', 'SSRI', 'H', 6],
  ['sertraline-50', 'Sertraline 50mg Tab', 'Sertraline', 'TAB', '50 mg', 'Oral', 'OD', 30, 'Tab', 'SSRI', 'H', 6],
  ['alprazolam-025', 'Alprazolam 0.25mg Tab', 'Alprazolam', 'TAB', '0.25 mg', 'Oral', 'HS', 7, 'Tab', 'BENZODIAZEPINE', 'H1', 2],
  ['clonazepam-05', 'Clonazepam 0.5mg Tab', 'Clonazepam', 'TAB', '0.5 mg', 'Oral', 'HS', 7, 'Tab', 'BENZODIAZEPINE', 'H1', 3],
  ['pregabalin-75', 'Pregabalin 75mg Cap', 'Pregabalin', 'CAP', '75 mg', 'Oral', 'HS', 14, 'Cap', 'GABAPENTINOID', 'H', 10],
  ['gabapentin-300', 'Gabapentin 300mg Cap', 'Gabapentin', 'CAP', '300 mg', 'Oral', 'HS', 14, 'Cap', 'GABAPENTINOID', 'H', 9],
  ['flunarizine-10', 'Flunarizine 10mg Tab', 'Flunarizine', 'TAB', '10 mg', 'Oral', 'HS', 14, 'Tab', 'CCB_NEURO', 'H', 3],
  ['betahistine-16', 'Betahistine 16mg Tab', 'Betahistine', 'TAB', '16 mg', 'Oral', 'TDS', 7, 'Tab', 'ANTIVERTIGO', 'H', 6],
  ['cinnarizine-25', 'Cinnarizine 25mg Tab', 'Cinnarizine', 'TAB', '25 mg', 'Oral', 'TDS', 5, 'Tab', 'ANTIVERTIGO', 'H', 2],
  ['levetiracetam-500', 'Levetiracetam 500mg Tab', 'Levetiracetam', 'TAB', '500 mg', 'Oral', 'BD', 30, 'Tab', 'ANTIEPILEPTIC', 'H', 10],
  ['thiocolch-4', 'Thiocolchicoside 4mg Cap', 'Thiocolchicoside', 'CAP', '4 mg', 'Oral', 'BD', 5, 'Cap', 'MUSCLE_RELAXANT', 'H', 9],

  // Supplements / vitamins / women's health
  ['calcium-d3', 'Calcium Carbonate 500mg + Vitamin D3 250IU Tab', 'Calcium + Cholecalciferol', 'TAB', '500 mg/250 IU', 'Oral', 'OD', 30, 'Tab', 'SUPPLEMENT', 'OTC', 4],
  ['vitd3-60k', 'Cholecalciferol 60000 IU Sachet', 'Cholecalciferol', 'SACHET', '60000 IU', 'Oral', 'Weekly', 56, 'Sachet', 'SUPPLEMENT', 'OTC', 35],
  ['b-complex', 'Vitamin B-Complex Cap', 'Vitamin B Complex', 'CAP', '—', 'Oral', 'OD', 30, 'Cap', 'SUPPLEMENT', 'OTC', 3],
  ['methylcobal-1500', 'Methylcobalamin 1500mcg Tab', 'Methylcobalamin', 'TAB', '1500 mcg', 'Oral', 'OD', 30, 'Tab', 'SUPPLEMENT', 'OTC', 8],
  ['iron-folic', 'Ferrous Ascorbate 100mg + Folic Acid 1.5mg Tab', 'Ferrous Ascorbate + Folic Acid', 'TAB', '100/1.5 mg', 'Oral', 'OD', 30, 'Tab', 'IRON', 'OTC', 7],
  ['folic-5', 'Folic Acid 5mg Tab', 'Folic Acid', 'TAB', '5 mg', 'Oral', 'OD', 30, 'Tab', 'SUPPLEMENT', 'OTC', 1],
  ['progesterone-200', 'Micronised Progesterone 200mg Cap', 'Progesterone', 'CAP', '200 mg', 'Oral', 'HS', 10, 'Cap', 'HORMONE', 'H', 30],
  ['tranexamic-500', 'Tranexamic Acid 500mg Tab', 'Tranexamic Acid', 'TAB', '500 mg', 'Oral', 'TDS', 3, 'Tab', 'ANTIFIBRINOLYTIC', 'H', 14],

  // Topicals / eye / ENT
  ['mupirocin-oint', 'Mupirocin 2% Ointment', 'Mupirocin', 'OINT', '2%', 'Topical', 'TDS', 7, 'Application', 'TOPICAL_ANTIBIOTIC', 'H', 120],
  ['clotrimazole-cream', 'Clotrimazole 1% Cream', 'Clotrimazole', 'CREAM', '1%', 'Topical', 'BD', 14, 'Application', 'AZOLE_ANTIFUNGAL', 'OTC', 70],
  ['luliconazole-cream', 'Luliconazole 1% Cream', 'Luliconazole', 'CREAM', '1%', 'Topical', 'OD', 14, 'Application', 'AZOLE_ANTIFUNGAL', 'H', 180],
  ['diclo-gel', 'Diclofenac 1% Gel', 'Diclofenac Diethylamine', 'GEL', '1%', 'Topical', 'TDS', 7, 'Application', 'TOPICAL_NSAID', 'OTC', 90],
  ['calamine-lotion', 'Calamine Lotion', 'Calamine', 'LOTION', '—', 'Topical', 'BD', 7, 'Application', 'TOPICAL', 'OTC', 85],
  ['moxi-eye', 'Moxifloxacin 0.5% Eye Drops', 'Moxifloxacin', 'DROPS', '0.5%', 'Ophthalmic', 'QID', 5, 'Drops', 'FLUOROQUINOLONE', 'H', 90],
  ['cmc-eye', 'Carboxymethylcellulose 0.5% Eye Drops', 'Carboxymethylcellulose', 'DROPS', '0.5%', 'Ophthalmic', 'QID', 30, 'Drops', 'LUBRICANT', 'OTC', 120],
  ['cipro-dex-ear', 'Ciprofloxacin + Dexamethasone Ear Drops', 'Ciprofloxacin + Dexamethasone', 'DROPS', '0.3/0.1%', 'Otic', 'TDS', 7, 'Drops', 'FLUOROQUINOLONE', 'H', 75],
  ['chlorhex-mw', 'Chlorhexidine 0.2% Mouthwash', 'Chlorhexidine Gluconate', 'MOUTHWASH', '0.2%', 'Oral rinse', 'BD', 7, 'ml', 'ANTISEPTIC', 'OTC', 110],

  // Injectables commonly given in OPD / ER
  ['inj-diclo-75', 'Inj. Diclofenac 75mg/3ml', 'Diclofenac Sodium', 'INJ', '75 mg', 'IM', 'STAT', 1, 'Amp', 'NSAID', 'H', 10],
  ['inj-ondan-4', 'Inj. Ondansetron 4mg/2ml', 'Ondansetron', 'INJ', '4 mg', 'IV', 'STAT', 1, 'Amp', 'ANTIEMETIC', 'H', 12],
  ['inj-panto-40', 'Inj. Pantoprazole 40mg', 'Pantoprazole', 'INJ', '40 mg', 'IV', 'OD', 1, 'Vial', 'PPI', 'H', 45],
  ['inj-tt', 'Inj. Tetanus Toxoid 0.5ml', 'Tetanus Toxoid', 'INJ', '0.5 ml', 'IM', 'STAT', 1, 'Amp', 'VACCINE', 'H', 15],
  ['inj-avil', 'Inj. Pheniramine 22.75mg/ml', 'Pheniramine Maleate', 'INJ', '22.75 mg/ml', 'IM', 'STAT', 1, 'Amp', 'ANTIHISTAMINE', 'H', 8],
];

const DRUG_CATALOG = ROWS.map(
  ([id, name, generic, form, strength, route, frequency, defaultDays, unit, drugClass, schedule, price, extra]) => ({
    id,
    name,
    generic,
    form,
    strength,
    route,
    frequency,
    defaultDays,
    unit,
    drugClass,
    schedule,
    price,
    category: 'medicine',
    ...(extra || {}),
  })
);

module.exports = { DRUG_CATALOG };
