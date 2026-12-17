import type { ClinicalConceptRole } from '@/lib/types';

export interface LexiconEntry {
  /** Patrones normalizados (sin tildes, minúsculas) en español o inglés */
  patterns: string[];
  englishTerm: string;
  /** Descriptor MeSH verificado; omitir si no existe descriptor exacto seguro */
  meshTerm?: string;
  synonyms: string[];
  role: ClinicalConceptRole;
}

/**
 * Léxico clínico bilingüe (ES/EN) orientado a fisioterapia con descriptores MeSH
 * verificados. Nunca inventa encabezados MeSH para términos no listados aquí.
 */
export const PHYSIOTHERAPY_LEXICON: LexiconEntry[] = [
  // --- Patologías y regiones anatómicas (Population) ---
  {
    patterns: [
      'dolor lumbar cronico',
      'lumbalgia cronica',
      'chronic low back pain',
    ],
    englishTerm: 'chronic low back pain',
    meshTerm: 'Low Back Pain',
    synonyms: ['chronic low back pain', 'low back pain', 'lumbago'],
    role: 'population',
  },
  {
    patterns: ['dolor lumbar', 'lumbalgia', 'low back pain'],
    englishTerm: 'low back pain',
    meshTerm: 'Low Back Pain',
    synonyms: ['low back pain', 'lumbar pain'],
    role: 'population',
  },
  {
    patterns: ['ciatica', 'sciatica'],
    englishTerm: 'sciatica',
    meshTerm: 'Sciatica',
    synonyms: ['sciatica', 'lumbar radiculopathy'],
    role: 'population',
  },
  {
    patterns: ['radiculopatia', 'radiculopathy'],
    englishTerm: 'radiculopathy',
    meshTerm: 'Radiculopathy',
    synonyms: ['radiculopathy', 'cervical radiculopathy', 'lumbar radiculopathy'],
    role: 'population',
  },
  {
    patterns: ['dolor cervical', 'cervicalgia', 'neck pain'],
    englishTerm: 'neck pain',
    meshTerm: 'Neck Pain',
    synonyms: ['neck pain', 'cervicalgia', 'cervical pain'],
    role: 'population',
  },
  {
    patterns: ['latigazo cervical', 'whiplash'],
    englishTerm: 'whiplash injuries',
    meshTerm: 'Whiplash Injuries',
    synonyms: ['whiplash', 'whiplash associated disorders'],
    role: 'population',
  },
  {
    patterns: [
      'tendinopatia rotuliana',
      'tendinitis rotuliana',
      'rodilla del saltador',
      'patellar tendinopathy',
      'jumper knee',
    ],
    englishTerm: 'patellar tendinopathy',
    meshTerm: 'Tendinopathy',
    synonyms: ['patellar tendinopathy', 'patellar tendinitis', 'jumper knee'],
    role: 'population',
  },
  {
    patterns: [
      'tendinopatia aquilea',
      'tendinopatia de aquiles',
      'achilles tendinopathy',
    ],
    englishTerm: 'achilles tendinopathy',
    meshTerm: 'Tendinopathy',
    synonyms: ['achilles tendinopathy', 'achilles tendinitis'],
    role: 'population',
  },
  {
    patterns: ['tendinopatia', 'tendinitis', 'tendon', 'tendinopathy'],
    englishTerm: 'tendinopathy',
    meshTerm: 'Tendinopathy',
    synonyms: ['tendinopathy', 'tendonitis', 'tendinosis'],
    role: 'population',
  },
  {
    patterns: [
      'manguito rotador',
      'rotator cuff',
      'lesion del manguito rotador',
    ],
    englishTerm: 'rotator cuff injuries',
    meshTerm: 'Rotator Cuff Injuries',
    synonyms: [
      'rotator cuff',
      'rotator cuff tendinopathy',
      'rotator cuff tear',
    ],
    role: 'population',
  },
  {
    patterns: [
      'pinzamiento subacromial',
      'sindrome subacromial',
      'hombro doloroso',
      'shoulder impingement',
      'subacromial pain',
    ],
    englishTerm: 'subacromial pain syndrome',
    meshTerm: 'Shoulder Impingement Syndrome',
    synonyms: [
      'shoulder impingement',
      'subacromial pain syndrome',
      'subacromial impingement',
    ],
    role: 'population',
  },
  {
    patterns: ['hombro congelado', 'capsulitis adhesiva', 'frozen shoulder'],
    englishTerm: 'adhesive capsulitis',
    meshTerm: 'Bursitis',
    synonyms: ['adhesive capsulitis', 'frozen shoulder'],
    role: 'population',
  },
  {
    patterns: [
      'epicondilalgia',
      'epicondilitis lateral',
      'codo de tenista',
      'lateral epicondylitis',
      'tennis elbow',
    ],
    englishTerm: 'lateral epicondylitis',
    meshTerm: 'Tennis Elbow',
    synonyms: ['lateral epicondylitis', 'lateral epicondylalgia', 'tennis elbow'],
    role: 'population',
  },
  {
    patterns: ['fascitis plantar', 'fasciopatia plantar', 'plantar fasciitis'],
    englishTerm: 'plantar fasciitis',
    meshTerm: 'Fasciitis, Plantar',
    synonyms: ['plantar fasciitis', 'plantar heel pain'],
    role: 'population',
  },
  {
    patterns: [
      'artrosis de rodilla',
      'osteoartritis de rodilla',
      'gonartrosis',
      'knee osteoarthritis',
    ],
    englishTerm: 'knee osteoarthritis',
    meshTerm: 'Osteoarthritis, Knee',
    synonyms: ['knee osteoarthritis', 'gonarthrosis'],
    role: 'population',
  },
  {
    patterns: ['artrosis de cadera', 'coxartrosis', 'hip osteoarthritis'],
    englishTerm: 'hip osteoarthritis',
    meshTerm: 'Osteoarthritis, Hip',
    synonyms: ['hip osteoarthritis', 'coxarthrosis'],
    role: 'population',
  },
  {
    patterns: ['artrosis', 'osteoartritis', 'osteoarthritis'],
    englishTerm: 'osteoarthritis',
    meshTerm: 'Osteoarthritis',
    synonyms: ['osteoarthritis', 'degenerative arthritis'],
    role: 'population',
  },
  {
    patterns: [
      'ligamento cruzado anterior',
      'reconstruccion lca',
      'reconstruccion del lca',
      'lca',
      'anterior cruciate ligament',
      'acl reconstruction',
    ],
    englishTerm: 'anterior cruciate ligament reconstruction',
    meshTerm: 'Anterior Cruciate Ligament Reconstruction',
    synonyms: [
      'anterior cruciate ligament',
      'ACL reconstruction',
      'ACL injury',
    ],
    role: 'population',
  },
  {
    patterns: ['esguince de tobillo', 'inestabilidad de tobillo', 'ankle sprain'],
    englishTerm: 'ankle sprain',
    meshTerm: 'Ankle Injuries',
    synonyms: ['ankle sprain', 'chronic ankle instability'],
    role: 'population',
  },
  {
    patterns: ['tunel carpiano', 'carpal tunnel'],
    englishTerm: 'carpal tunnel syndrome',
    meshTerm: 'Carpal Tunnel Syndrome',
    synonyms: ['carpal tunnel syndrome'],
    role: 'population',
  },
  {
    patterns: ['dolor miofascial', 'puntos gatillo', 'myofascial pain'],
    englishTerm: 'myofascial pain syndromes',
    meshTerm: 'Myofascial Pain Syndromes',
    synonyms: ['myofascial pain', 'trigger points'],
    role: 'population',
  },
  {
    patterns: ['fibromialgia', 'fibromyalgia'],
    englishTerm: 'fibromyalgia',
    meshTerm: 'Fibromyalgia',
    synonyms: ['fibromyalgia'],
    role: 'population',
  },
  {
    patterns: ['suelo pelvico', 'incontinencia urinaria', 'pelvic floor'],
    englishTerm: 'pelvic floor disorders',
    meshTerm: 'Pelvic Floor Disorders',
    synonyms: ['pelvic floor', 'pelvic floor muscle training'],
    role: 'population',
  },
  {
    patterns: ['ictus', 'acv', 'accidente cerebrovascular', 'stroke'],
    englishTerm: 'stroke rehabilitation',
    meshTerm: 'Stroke Rehabilitation',
    synonyms: ['stroke', 'post-stroke', 'stroke rehabilitation'],
    role: 'population',
  },
  {
    patterns: ['epoc', 'copd'],
    englishTerm: 'chronic obstructive pulmonary disease',
    meshTerm: 'Pulmonary Disease, Chronic Obstructive',
    synonyms: ['COPD', 'pulmonary rehabilitation'],
    role: 'population',
  },
  {
    patterns: ['escoliosis', 'scoliosis'],
    englishTerm: 'scoliosis',
    meshTerm: 'Scoliosis',
    synonyms: ['scoliosis', 'idiopathic scoliosis'],
    role: 'population',
  },
  {
    patterns: ['temporomandibular', 'atm', 'bruxismo', 'temporomandibular'],
    englishTerm: 'temporomandibular joint disorders',
    meshTerm: 'Temporomandibular Joint Disorders',
    synonyms: ['temporomandibular disorders', 'TMD'],
    role: 'population',
  },

  // --- Intervenciones y modalidades terapéuticas (Intervention / Comparator) ---
  {
    patterns: [
      'ejercicio excentrico',
      'entrenamiento excentrico',
      'carga excentrica',
      'eccentric exercise',
      'eccentric training',
    ],
    englishTerm: 'eccentric exercise',
    meshTerm: 'Exercise Therapy',
    synonyms: ['eccentric exercise', 'eccentric training', 'eccentric loading'],
    role: 'intervention',
  },
  {
    patterns: [
      'ejercicio terapeutico',
      'ejercicios terapeuticos',
      'exercise therapy',
      'therapeutic exercise',
    ],
    englishTerm: 'exercise therapy',
    meshTerm: 'Exercise Therapy',
    synonyms: ['exercise therapy', 'therapeutic exercise'],
    role: 'intervention',
  },
  {
    patterns: [
      'entrenamiento de fuerza',
      'fuerza muscular',
      'resistencia progresiva',
      'heavy slow resistance',
      'resistance training',
    ],
    englishTerm: 'resistance training',
    meshTerm: 'Resistance Training',
    synonyms: [
      'resistance training',
      'strength training',
      'heavy slow resistance',
    ],
    role: 'intervention',
  },
  {
    patterns: ['control motor', 'estabilizacion lumbar', 'motor control'],
    englishTerm: 'motor control exercise',
    meshTerm: 'Exercise Therapy',
    synonyms: ['motor control exercise', 'core stabilization'],
    role: 'intervention',
  },
  {
    patterns: ['estiramiento', 'estiramientos', 'stretching'],
    englishTerm: 'stretching exercises',
    meshTerm: 'Muscle Stretching Exercises',
    synonyms: ['stretching', 'muscle stretching'],
    role: 'intervention',
  },
  {
    patterns: [
      'terapia manual',
      'movilizacion articular',
      'manipulacion vertebral',
      'manual therapy',
    ],
    englishTerm: 'manual therapy',
    meshTerm: 'Musculoskeletal Manipulations',
    synonyms: [
      'manual therapy',
      'joint mobilization',
      'spinal manipulation',
    ],
    role: 'intervention',
  },
  {
    patterns: ['puncion seca', 'dry needling'],
    englishTerm: 'dry needling',
    meshTerm: 'Dry Needling',
    synonyms: ['dry needling', 'trigger point dry needling'],
    role: 'intervention',
  },
  {
    patterns: [
      'ondas de choque',
      'shockwave',
      'extracorporeal shockwave',
    ],
    englishTerm: 'extracorporeal shockwave therapy',
    meshTerm: 'Extracorporeal Shockwave Therapy',
    synonyms: ['shockwave therapy', 'ESWT', 'extracorporeal shockwave'],
    role: 'intervention',
  },
  {
    patterns: ['tens', 'electroestimulacion', 'electroterapia'],
    englishTerm: 'transcutaneous electric nerve stimulation',
    meshTerm: 'Transcutaneous Electric Nerve Stimulation',
    synonyms: ['TENS', 'electrotherapy', 'electric stimulation'],
    role: 'intervention',
  },
  {
    patterns: ['ultrasonido terapeutico', 'therapeutic ultrasound'],
    englishTerm: 'ultrasonic therapy',
    meshTerm: 'Ultrasonic Therapy',
    synonyms: ['therapeutic ultrasound', 'ultrasonic therapy'],
    role: 'intervention',
  },
  {
    patterns: ['hidroterapia', 'terapia acuatica', 'aquatic therapy'],
    englishTerm: 'aquatic therapy',
    meshTerm: 'Hydrotherapy',
    synonyms: ['aquatic therapy', 'hydrotherapy', 'aquatic exercise'],
    role: 'intervention',
  },
  {
    patterns: ['kinesiotape', 'kinesiotaping', 'vendaje neuromuscular'],
    englishTerm: 'kinesio taping',
    meshTerm: 'Athletic Tape',
    synonyms: ['kinesio taping', 'kinesiotaping', 'elastic therapeutic tape'],
    role: 'intervention',
  },
  {
    patterns: [
      'educacion en dolor',
      'neurociencia del dolor',
      'pain neuroscience education',
    ],
    englishTerm: 'pain neuroscience education',
    meshTerm: 'Patient Education as Topic',
    synonyms: ['pain neuroscience education', 'pain education'],
    role: 'intervention',
  },
  {
    patterns: ['rehabilitacion pulmonar', 'fisioterapia respiratoria', 'pulmonary rehabilitation'],
    englishTerm: 'pulmonary rehabilitation',
    meshTerm: 'Pulmonary Rehabilitation',
    synonyms: ['pulmonary rehabilitation', 'respiratory physiotherapy', 'chest physiotherapy'],
    role: 'intervention',
  },
  {
    patterns: ['fisioterapia', 'rehabilitacion', 'physiotherapy', 'physical therapy'],
    englishTerm: 'physical therapy',
    meshTerm: 'Physical Therapy Modalities',
    synonyms: ['physiotherapy', 'physical therapy', 'rehabilitation'],
    role: 'intervention',
  },
  {
    patterns: ['telerrehabilitacion', 'telerehabilitacion', 'telerehabilitation'],
    englishTerm: 'telerehabilitation',
    meshTerm: 'Telerehabilitation',
    synonyms: ['telerehabilitation', 'remote rehabilitation'],
    role: 'intervention',
  },
  {
    patterns: ['restriccion del flujo sanguineo', 'blood flow restriction', 'bfr'],
    englishTerm: 'blood flow restriction training',
    meshTerm: 'Resistance Training',
    synonyms: ['blood flow restriction', 'BFR training'],
    role: 'intervention',
  },

  // --- Desenlaces (Outcomes) ---
  {
    patterns: ['dolor', 'alivio del dolor', 'pain'],
    englishTerm: 'pain',
    meshTerm: 'Pain',
    synonyms: ['pain', 'pain intensity'],
    role: 'outcome',
  },
  {
    patterns: ['discapacidad', 'funcionalidad', 'funcion', 'disability', 'function'],
    englishTerm: 'disability and function',
    meshTerm: 'Disability Evaluation',
    synonyms: ['disability', 'functional outcome', 'physical function'],
    role: 'outcome',
  },
  {
    patterns: ['rango de movimiento', 'movilidad articular', 'range of motion'],
    englishTerm: 'range of motion',
    meshTerm: 'Range of Motion, Articular',
    synonyms: ['range of motion', 'ROM', 'joint mobility'],
    role: 'outcome',
  },
  {
    patterns: ['retorno al deporte', 'vuelta al deporte', 'return to sport'],
    englishTerm: 'return to sport',
    meshTerm: 'Return to Sport',
    synonyms: ['return to sport', 'return to play'],
    role: 'outcome',
  },
  {
    patterns: ['calidad de vida', 'quality of life'],
    englishTerm: 'quality of life',
    meshTerm: 'Quality of Life',
    synonyms: ['quality of life', 'QoL'],
    role: 'outcome',
  },
  {
    patterns: ['equilibrio', 'control postural', 'balance', 'prevencion de caidas'],
    englishTerm: 'postural balance',
    meshTerm: 'Postural Balance',
    synonyms: ['postural balance', 'balance', 'fall prevention'],
    role: 'outcome',
  },
];

export const CLINICAL_STOPWORDS = new Set([
  // Español
  'a', 'al', 'algo', 'ante', 'bajo', 'cual', 'cuales', 'como', 'con', 'contra',
  'de', 'del', 'desde', 'donde', 'durante', 'e', 'efectividad', 'efectivo',
  'efectiva', 'eficacia', 'el', 'ella', 'ellos', 'en', 'entre', 'es', 'esa',
  'ese', 'eso', 'esta', 'este', 'esto', 'estos', 'evidencia', 'frente', 'fue',
  'ha', 'han', 'hasta', 'hay', 'la', 'las', 'le', 'les', 'lo', 'los', 'mas',
  'mejor', 'mejora', 'mejoran', 'menos', 'mi', 'muy', 'no', 'o', 'otra', 'otro',
  'paciente', 'pacientes', 'para', 'pero', 'personas', 'por', 'porque', 'puede',
  'que', 'se', 'segun', 'ser', 'si', 'sin', 'sobre', 'son', 'su', 'sus',
  'tambien', 'tiene', 'tratamiento', 'un', 'una', 'unas', 'uno', 'unos', 'usar',
  'util', 'vs', 'versus', 'y', 'ya',
  // Inglés
  'an', 'and', 'are', 'as', 'at', 'be', 'between', 'by', 'can', 'compare',
  'compared', 'comparison', 'do', 'does', 'effective', 'effectiveness',
  'efficacy', 'evidence', 'for', 'from', 'how', 'in', 'into', 'is', 'it', 'of',
  'on', 'or', 'patients', 'people', 'than', 'that', 'the', 'their', 'these',
  'this', 'to', 'treatment', 'versus', 'what', 'when', 'which', 'with',
]);
