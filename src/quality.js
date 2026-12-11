// Profil de qualité : « low » pour téléphones/tablettes, « high » pour ordinateurs.
// Forçable pour les tests : ?quality=low ou ?quality=high
const coarse = matchMedia('(pointer: coarse)').matches;
// < 600 px de côté = téléphone ; les portables 1366×768 restent en « high »
const smallScreen = Math.min(screen.width, screen.height) < 600;
const forced = new URLSearchParams(location.search).get('quality');
const low = forced ? forced === 'low' : coarse || smallScreen;

/** Puce graphique intégrée : mêmes décors, mais moins de pixels à calculer. */
const integrated = (() => {
  const gl = document.createElement('canvas').getContext('webgl');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return /Intel|Radeon\(TM\) Graphics|Radeon Graphics/i.test(name) && !/Arc/i.test(name);
})();

export const QUALITY = low
  ? {
      tier: 'low',
      maxDpr: 1.25, // résolution de départ
      minDpr: 0.75, // plancher de la résolution adaptative
      shadows: false,
      extraLights: false, // spots du truss + lavages de tribunes
      cones: false, // faisceaux volumétriques
      dust: 220,
      courtPxPerMeter: 73, // texture terrain 2044 × 1095
      anisotropy: 4,
      msaa: 2, // échantillons d'anti-crénelage
      hemi: 0.6, // compense les spots supprimés
      fill: 0.75,
    }
  : {
      tier: 'high',
      maxDpr: integrated ? 1 : 1.5,
      minDpr: 0.75,
      shadows: true,
      extraLights: true,
      cones: true,
      dust: 700,
      courtPxPerMeter: 146,
      anisotropy: 8,
      msaa: integrated ? 2 : 4,
      hemi: 0.28,
      fill: 0.3,
    };

export const IS_TOUCH = coarse;
