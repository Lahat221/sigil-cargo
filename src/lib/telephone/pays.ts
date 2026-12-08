/**
 * Règles de numérotation par pays : indicatif, longueur du numéro national, préfixes de mobile
 * et de fixe. Sert aux listes de pays des formulaires et au contrôle des numéros (WhatsApp
 * n'existe en pratique que sur un mobile).
 */

export type PaysTelephone = {
  /** Indicatif avec « + » (ex. « +221 »). */
  code: string;
  nom: string;
  drapeau: string;
  /** Un zéro initial est écrit en national mais ne fait pas partie du numéro international. */
  zeroInitial: boolean;
  /** Longueurs possibles du numéro national (sans zéro initial ni indicatif). */
  longueurs: number[];
  mobile: (national: string) => boolean;
  fixe?: (national: string) => boolean;
  /** Numéros surtaxés / spéciaux : jamais de WhatsApp. */
  special?: (national: string) => boolean;
  /** Tout numéro de longueur valide qui n'est pas un mobile est une ligne fixe. */
  autreEstFixe?: boolean;
};

const entre = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

export const PAYS_TELEPHONE: PaysTelephone[] = [
  { code: "+33", nom: "France", drapeau: "🇫🇷", zeroInitial: true, longueurs: [9], mobile: (n) => /^[67]/.test(n), fixe: (n) => /^[1-59]/.test(n), special: (n) => /^8/.test(n) },
  { code: "+221", nom: "Sénégal", drapeau: "🇸🇳", zeroInitial: false, longueurs: [9], mobile: (n) => /^7[05678]/.test(n), fixe: (n) => /^3[03]/.test(n) },
  { code: "+224", nom: "Guinée", drapeau: "🇬🇳", zeroInitial: false, longueurs: [9], mobile: (n) => /^6/.test(n), fixe: (n) => /^3/.test(n) },
  { code: "+49", nom: "Allemagne", drapeau: "🇩🇪", zeroInitial: true, longueurs: entre(6, 11), mobile: (n) => /^1[567]\d{8,9}$/.test(n), autreEstFixe: true },
  { code: "+39", nom: "Italie", drapeau: "🇮🇹", zeroInitial: false, longueurs: entre(6, 11), mobile: (n) => /^3\d{8,9}$/.test(n), fixe: (n) => /^0/.test(n) },
  { code: "+212", nom: "Maroc", drapeau: "🇲🇦", zeroInitial: true, longueurs: [9], mobile: (n) => /^[67]/.test(n), fixe: (n) => /^5/.test(n), special: (n) => /^8/.test(n) },
  { code: "+34", nom: "Espagne", drapeau: "🇪🇸", zeroInitial: false, longueurs: [9], mobile: (n) => /^[67]/.test(n), autreEstFixe: true },
  { code: "+44", nom: "Royaume-Uni", drapeau: "🇬🇧", zeroInitial: true, longueurs: [10], mobile: (n) => /^7/.test(n), autreEstFixe: true },
  { code: "+352", nom: "Luxembourg", drapeau: "🇱🇺", zeroInitial: false, longueurs: entre(4, 9), mobile: (n) => /^6\d{8}$/.test(n), autreEstFixe: true },
  { code: "+32", nom: "Belgique", drapeau: "🇧🇪", zeroInitial: true, longueurs: [8, 9], mobile: (n) => /^4\d{8}$/.test(n), autreEstFixe: true },
  { code: "+41", nom: "Suisse", drapeau: "🇨🇭", zeroInitial: true, longueurs: [9], mobile: (n) => /^7[5-9]/.test(n), autreEstFixe: true },
  { code: "+31", nom: "Pays-Bas", drapeau: "🇳🇱", zeroInitial: true, longueurs: [9], mobile: (n) => /^6/.test(n), autreEstFixe: true },
  { code: "+351", nom: "Portugal", drapeau: "🇵🇹", zeroInitial: false, longueurs: [9], mobile: (n) => /^9[1236]/.test(n), autreEstFixe: true },
  { code: "+1", nom: "États-Unis / Canada", drapeau: "🇺🇸", zeroInitial: false, longueurs: [10], mobile: () => true },
  { code: "+223", nom: "Mali", drapeau: "🇲🇱", zeroInitial: false, longueurs: [8], mobile: (n) => /^[5-9]/.test(n), fixe: (n) => /^2/.test(n) },
  { code: "+225", nom: "Côte d'Ivoire", drapeau: "🇨🇮", zeroInitial: false, longueurs: [8, 10], mobile: (n) => (n.length === 10 ? /^0[157]/.test(n) : /^[4-9]/.test(n)), fixe: (n) => /^2[1-7]/.test(n) || (n.length === 8 && /^[23]/.test(n)) },
  { code: "+226", nom: "Burkina Faso", drapeau: "🇧🇫", zeroInitial: false, longueurs: [8], mobile: (n) => /^[5-7]/.test(n), fixe: (n) => /^2/.test(n) },
  { code: "+227", nom: "Niger", drapeau: "🇳🇪", zeroInitial: false, longueurs: [8], mobile: (n) => /^[89]/.test(n), fixe: (n) => /^2/.test(n) },
  { code: "+228", nom: "Togo", drapeau: "🇹🇬", zeroInitial: false, longueurs: [8], mobile: (n) => /^[79]/.test(n), fixe: (n) => /^2/.test(n) },
  { code: "+229", nom: "Bénin", drapeau: "🇧🇯", zeroInitial: false, longueurs: [8, 10], mobile: (n) => (n.length === 10 ? /^01/.test(n) : /^[4-9]/.test(n)), fixe: (n) => /^2/.test(n) },
  { code: "+222", nom: "Mauritanie", drapeau: "🇲🇷", zeroInitial: false, longueurs: [8], mobile: (n) => /^[234]/.test(n) },
  { code: "+220", nom: "Gambie", drapeau: "🇬🇲", zeroInitial: false, longueurs: [7], mobile: (n) => /^[2-9]/.test(n) },
  { code: "+237", nom: "Cameroun", drapeau: "🇨🇲", zeroInitial: false, longueurs: [9], mobile: (n) => /^6/.test(n), fixe: (n) => /^2/.test(n) },
  { code: "+213", nom: "Algérie", drapeau: "🇩🇿", zeroInitial: true, longueurs: [9], mobile: (n) => /^[567]/.test(n), fixe: (n) => /^[23]/.test(n) },
  { code: "+216", nom: "Tunisie", drapeau: "🇹🇳", zeroInitial: false, longueurs: [8], mobile: (n) => /^[2459]/.test(n), fixe: (n) => /^7/.test(n) },
  { code: "+230", nom: "Maurice", drapeau: "🇲🇺", zeroInitial: false, longueurs: [7, 8], mobile: (n) => /^5/.test(n), fixe: (n) => /^[246]/.test(n) },
];

/** Liste pour les menus déroulants des formulaires : drapeau + indicatif, France et Sénégal d'abord. */
export const INDICATIFS = PAYS_TELEPHONE.map((p) => ({ code: p.code, label: `${p.drapeau} ${p.code}`, nom: p.nom }));

export function paysParCode(code: string | null | undefined): PaysTelephone | null {
  const chiffres = (code ?? "").replace(/\D/g, "");
  return PAYS_TELEPHONE.find((p) => p.code === `+${chiffres}`) ?? null;
}

/** Indicatifs du plus long au plus court (352 avant 3, 221 avant 2…) pour reconnaître le début d'un numéro. */
export const PAYS_PAR_INDICATIF_LONG = [...PAYS_TELEPHONE].sort((a, b) => b.code.length - a.code.length);
