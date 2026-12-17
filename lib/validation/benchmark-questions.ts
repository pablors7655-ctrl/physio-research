export interface ClinicalBenchmarkQuestion {
  id: string;
  area: string;
  question: string;
  expectedKeywords: string[];
}

export const PHASE5_BENCHMARK_QUESTIONS: ClinicalBenchmarkQuestion[] = [
  // 1. Dolor lumbar
  {
    id: 'Q01',
    area: 'Dolor lumbar',
    question:
      '¿Qué efectividad tiene el ejercicio de control motor frente al ejercicio general en el dolor lumbar crónico?',
    expectedKeywords: ['low back pain', 'motor control', 'exercise'],
  },
  {
    id: 'Q02',
    area: 'Dolor lumbar',
    question:
      '¿Es útil la manipulación vertebral en pacientes con lumbalgia aguda sin radiculopatía?',
    expectedKeywords: ['low back pain', 'manipulation', 'acute'],
  },

  // 2. Dolor cervical
  {
    id: 'Q03',
    area: 'Dolor cervical',
    question:
      '¿Qué evidencia existe sobre el fortalecimiento cervical en la cervicalgia crónica inespecífica?',
    expectedKeywords: ['neck pain', 'strengthening', 'exercise'],
  },
  {
    id: 'Q04',
    area: 'Dolor cervical',
    question:
      '¿Es eficaz la movilización cervical combinada con ejercicio terapéutico en la radiculopatía cervical?',
    expectedKeywords: ['cervical radiculopathy', 'mobilization', 'exercise'],
  },

  // 3. Hombro y manguito rotador
  {
    id: 'Q05',
    area: 'Hombro y manguito rotador',
    question:
      '¿Es superior el ejercicio terapéutico a la descompresión subacromial quirúrgica en el síndrome de dolor subacromial?',
    expectedKeywords: ['subacromial', 'exercise', 'surgery'],
  },
  {
    id: 'Q06',
    area: 'Hombro y manguito rotador',
    question:
      '¿Qué efectividad tiene el entrenamiento de carga progresiva en las roturas degenerativas del manguito rotador?',
    expectedKeywords: ['rotator cuff', 'exercise', 'tear'],
  },

  // 4. Tendinopatías
  {
    id: 'Q07',
    area: 'Tendinopatías',
    question:
      '¿Es efectivo el ejercicio excéntrico frente a las ondas de choque en la tendinopatía rotuliana?',
    expectedKeywords: ['patellar tendinopathy', 'eccentric', 'shockwave'],
  },
  {
    id: 'Q08',
    area: 'Tendinopatías',
    question:
      'Comparación entre ejercicio excéntrico y heavy slow resistance en tendinopatía aquílea',
    expectedKeywords: ['achilles tendinopathy', 'eccentric', 'resistance'],
  },

  // 5. Terapia manual
  {
    id: 'Q09',
    area: 'Terapia manual',
    question:
      '¿Aporta beneficio añadir terapia manual al ejercicio terapéutico en la artrosis de rodilla?',
    expectedKeywords: ['knee osteoarthritis', 'manual therapy', 'exercise'],
  },
  {
    id: 'Q10',
    area: 'Terapia manual',
    question:
      'Efectividad de la movilización articular con movimiento de Mulligan en la epicondilalgia lateral',
    expectedKeywords: ['lateral epicondylalgia', 'mulligan', 'mobilization'],
  },

  // 6. Punción seca (incluye caso real con errata)
  {
    id: 'Q11',
    area: 'Punción seca',
    question: 'puncion seca en infrespinoso',
    expectedKeywords: ['dry needling', 'infraspinatus'],
  },
  {
    id: 'Q12',
    area: 'Punción seca',
    question:
      '¿Reduce el dolor a corto plazo la punción seca en puntos gatillo miofasciales del trapecio superior?',
    expectedKeywords: ['dry needling', 'trapezius', 'myofascial'],
  },

  // 7. Ejercicio terapéutico
  {
    id: 'Q13',
    area: 'Ejercicio terapéutico',
    question:
      '¿Es eficaz el entrenamiento de fuerza con restricción del flujo sanguíneo tras reconstrucción del LCA?',
    expectedKeywords: ['blood flow restriction', 'anterior cruciate ligament'],
  },
  {
    id: 'Q14',
    area: 'Ejercicio terapéutico',
    question:
      '¿Qué dosis o frecuencia de ejercicio terapéutico reduce el dolor en la artrosis de cadera?',
    expectedKeywords: ['hip osteoarthritis', 'exercise', 'pain'],
  },

  // 8. Dolor crónico
  {
    id: 'Q15',
    area: 'Dolor crónico',
    question:
      '¿Es efectivo el ejercicio aeróbico frente al entrenamiento de fuerza en la fibromialgia?',
    expectedKeywords: ['fibromyalgia', 'aerobic', 'resistance'],
  },
  {
    id: 'Q16',
    area: 'Dolor crónico',
    question:
      '¿Mejora la función física el ejercicio graduado en pacientes con dolor musculoesquelético crónico?',
    expectedKeywords: ['chronic pain', 'graded', 'exercise'],
  },

  // 9. Educación terapéutica
  {
    id: 'Q17',
    area: 'Educación terapéutica',
    question:
      '¿Mejora los resultados clínicos combinar educación en neurociencia del dolor con ejercicio en lumbalgia crónica?',
    expectedKeywords: ['pain neuroscience education', 'low back pain', 'exercise'],
  },
  {
    id: 'Q18',
    area: 'Educación terapéutica',
    question:
      '¿Es efectiva la educación terapéutica del paciente para reducir la kinesiofobia en dolor cervical crónico?',
    expectedKeywords: ['education', 'kinesiophobia', 'neck pain'],
  },

  // 10. Rehabilitación musculoesquelética
  {
    id: 'Q19',
    area: 'Rehabilitación musculoesquelética',
    question:
      '¿Previene nuevas lesiones el entrenamiento neuromuscular en la inestabilidad crónica de tobillo?',
    expectedKeywords: ['ankle instability', 'neuromuscular', 'balance'],
  },
  {
    id: 'Q20',
    area: 'Rehabilitación musculoesquelética',
    question:
      '¿Qué criterios objetivos y rehabilitación favorecen el retorno al deporte seguro tras reconstrucción del LCA?',
    expectedKeywords: ['anterior cruciate ligament', 'return to sport', 'rehabilitation'],
  },
];
