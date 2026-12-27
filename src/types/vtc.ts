export type ServiceStatus = 'En service' | 'En pause' | 'Fin de service';

export type FiscalStatus =
  | 'Auto Entrepreneur'
  | 'Micro-entreprise'
  | 'EURL (IS)'
  | 'EURL (IR)'
  | 'SASU (IS)'
  | 'SASU / EURL (IS)'
  | 'Entreprise Individuelle'
  | 'Autre';

export type AppTab =
  | 'home'
  | 'analyse'
  | 'courses'
  | 'finances'
  | 'entretien'
  | 'gps'
  | 'settings'
  | 'guides'
  | 'abonnements';

export interface DriverSettings {
  niveauAbonnement: string;
  commissionUber: number;
  commissionBolt: number;
  commissionHeetch: number;
  commissionAutre: number;
  statutFiscal: FiscalStatus;
  acre: boolean;
  tauxCotisationSociete: number;
  tvaApplicable: boolean;
  salaireSouhaite: number;
  prixCarburant: number;
  consommation: number;
  villeFinService: string;
  seuilVert: number;
  seuilRouge: number;
  seuilRentabilite: number;
  objectifSession: number;
  objectifMensuel?: number;
  joursTravailParSemaine?: number;
  tvaDeclarationFreq?: 'trimestrielle' | 'mensuelle';
  tvaDeclaredAtIso?: string | null;
  tvaLastDeclaredAmount?: number | null;
  tvaDeductibleEntries?: DeductibleTvaEntry[];
  entretienVehicule?: VehicleMaintenanceState;
  pleinsCarburant?: FuelFillUpRecord[];
  alerteBouchonsActive?: boolean;
  seuilAlerteBouchonsPct?: number;
  coutKmMoyenActuel?: number | null;
  coutKmMoyenUpdatedAtIso?: string | null;
  coutKmFenetreMois?: 3 | 6 | 12;
  favoriteTransitHub?: { type: 'train' | 'airport'; code: string; name: string; lat?: number; lng?: number } | null;
  transitFavoriteHubs?: Array<{ type: 'train' | 'airport'; code: string; name: string; city?: string; lat?: number; lng?: number }>;
  hiddenTransitHubCodes?: string[];
  onboardingCompletedAtIso?: string | null;
  theme: 'dark' | 'light';
}

export type MaintenanceCategory =
  | 'revision'
  | 'pneus'
  | 'freins'
  | 'reparation'
  | 'controle_technique'
  | 'assurance'
  | 'carte_pro'
  | 'nettoyage'
  | 'autre';

export type MaintenanceExpenseTarget = 'fixe' | 'ponctuelle' | 'aucune';
export type MaintenanceExpenseBasis = 'HT' | 'TTC';

export interface MaintenanceItem {
  id: string;
  label: string;
  category: MaintenanceCategory;
  intervalKm?: number | null;
  lastDoneKm?: number | null;
  intervalMonths?: number | null;
  lastDoneDate?: string | null;
  notes?: string;
}

export interface MaintenanceInvoiceRecord {
  id: string;
  itemId?: string | null;
  category: MaintenanceCategory;
  label: string;
  date: string;
  km?: number | null;
  montantHt: number;
  tvaPct: number;
  montantTtc: number;
  garage?: string;
  numeroFacture?: string;
  notes?: string;
  targetExpenseType: MaintenanceExpenseTarget;
  expenseBasis?: MaintenanceExpenseBasis;
  syncedAmount?: number | null;
  linkedExpenseId?: string | null;
  createdAt: string;
}

export interface DeductibleTvaEntry {
  id: string;
  sourceType: 'fixe' | 'ponctuelle' | 'entretien';
  linkedExpenseId?: string | null;
  linkedMaintenanceId?: string | null;
  label: string;
  date: string; // YYYY-MM-DD
  montantHt: number;
  tvaPct: number;
  montantTva: number;
  montantTtc: number;
}

export interface VehicleMaintenanceState {
  odometreKm: number;
  odometreUpdatedAtIso: string | null;
  items: MaintenanceItem[];
  historique?: MaintenanceInvoiceRecord[];
}

export interface FuelFillUpRecord {
  id: string;
  date: string; // YYYY-MM-DD
  odometreKm: number;
  kmParcourus?: number | null;
  litres: number;
  prixLitre: number;
  carburant?: string;
  station?: string;
  numeroTicket?: string;
  montantHt: number;
  tvaPct: number;
  montantTva: number;
  montantTtc: number;
  pleinComplet: boolean;
  consoReelleL100?: number | null;
  linkedExpenseId?: string | null;
  expenseBasis?: MaintenanceExpenseBasis;
  syncedAmount?: number | null;
  createdAt: string;
}

export type UnlockFeature =
  | 'ocr_bulle'
  | 'csv_import'
  | 'stats_analyse'
  | 'stats_zones'
  | 'ocr_justificatifs'
  | 'finances_compta'
  | 'finances_comparatif'
  | 'finances_export'
  | 'events_radar'
  | 'transit_radar'
  | 'airport_radar'
  | 'transit_alerts';

export interface UserUnlock {
  id?: number;
  user_id: string;
  feature: UnlockFeature;
  unlock_until: string;
  created_at?: string;
}

export interface UserProfile {
  id: string;
  email: string;
  statut_abonnement: string;
  unlock_until?: string | null;
}

export interface CourseAnalyse {
  id: string;
  user_id: string;
  capture_url?: string | null;
  ocr_statut?: string | null;
  ocr_job_id?: string | null;
  decision_chauffeur?: string | null;
  decision_at?: string | null;
  plateforme?: string | null;
  date_capture?: string | null;
  prix_annonce?: number | null;
  temps_approche_min?: number | null;
  temps_course_min?: number | null;
  distance_approche_km?: number | null;
  distance_course_km?: number | null;
  temps_total_min?: number | null;
  distance_totale_km?: number | null;
  google_temps_min?: number | null;
  google_distance_km?: number | null;
  euro_km_previsionnel?: number | null;
  euro_heure_previsionnel?: number | null;
  score_approche_pct?: number | null;
  score_approche_pct_calc?: number | null;
  score_global?: number | null;
  niveau_course?: string | null;
  adresse_depart?: string | null;
  adresse_arrivee?: string | null;
  ville_arrivee?: string | null;
  cp_arrivee?: string | null;
  created_at?: string;
  updated_at?: string | null;
}

export interface CoursePlateforme {
  id: string;
  user_id: string;
  date_course: string;
  ca_brut: number;
  heures?: number | null;
  kilometres: number;
  prix_carburant?: number | null;
  consommation?: number | null;
  plateforme: string;
  adresse_depart?: string | null;
  adresse_arrivee?: string | null;
  course_analyse_id?: string | null;
  created_at?: string;
}

export interface CoursePrivee {
  id: string;
  user_id: string;
  libelle: string;
  montant_ttc: number;
  heures?: number | null;
  kilometres: number;
  prix_carburant?: number | null;
  consommation?: number | null;
  date_course: string;
  created_at?: string;
}

export interface VueToutesLesCourses {
  id?: string;
  user_id?: string;
  date_course?: string;
  type_course?: string;
  plateforme?: string | null;
  libelle?: string | null;
  ca_brut?: number | null;
  montant_ttc?: number | null;
  kilometres?: number | null;
  heures?: number | null;
  adresse_depart?: string | null;
  adresse_arrivee?: string | null;
}

export interface VueSyntheseFinanciere {
  user_id?: string;
  ca_semaine?: number | null;
  km_mois?: number | null;
  ca_mois?: number | null;
  ca_plateforme?: number | null;
  ca_total?: number | null;
  total_charges?: number | null;
  marge_nette?: number | null;
}

export interface DashboardJour {
  user_id?: string;
  jour?: string;
  ca_jour?: number | null;
  km_jour?: number | null;
  nombre_courses?: number | null;
  marge_nette?: number | null;
}

export interface DashboardMois {
  user_id?: string;
  ca_mois?: number | null;
  km_mois?: number | null;
  ca_brut?: number | null;
  ca_net?: number | null;
  ca_brut_prec?: number | null;
  ca_net_prec?: number | null;
  jours_travailles?: number | null;
  jours_travailles_prec?: number | null;
  ecart_jours_travailles?: number | null;
  km_parcourus?: number | null;
  km_parcourus_prec?: number | null;
  ecart_km_parcourus?: number | null;
  moyenne_jour?: number | null;
  moyenne_jour_prec?: number | null;
  ecart_moyenne_jour?: number | null;
  meilleure_journee?: number | null;
  date_meilleure_journee?: string | null;
  meilleure_semaine?: number | null;
  pct_ca_brut?: number | null;
  pct_ca_net?: number | null;
}

export interface VueFraisVariablesMois {
  user_id?: string;
  cout_carburant_cumule?: number | null;
  total_tva_estimee?: number | null;
  total_kilometres?: number | null;
}

export interface ChargeFixe {
  id: string;
  user_id: string;
  nom: string;
  montant: number;
  date_charge: string;
  created_at?: string;
}

export interface DepensePonctuelle {
  id: string;
  user_id: string;
  libelle: string;
  montant: number;
  date_depense: string;
  created_at?: string;
}

export interface TempsTravailRecord {
  id: string;
  user_id: string;
  status: ServiceStatus;
  created_at: string;
}
