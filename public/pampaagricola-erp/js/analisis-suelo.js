/* Análisis de suelo → recomendación de fertilización.
   Motor puro (sin DOM): recibe el análisis cargado en el módulo y devuelve dosis por nutriente,
   productos comerciales y alertas. Lo usa index.html (window.PampaSuelo) y se puede probar con Node.

   Criterios (región pampeana, INTA / Fertilizar / IPNI Cono Sur):
   - N: balance. Disponibilidad objetivo = rinde (t/ha de grano o t MS/ha en forrajeras) × requerimiento (kg N/t); se descuenta el
     N-nitratos del suelo a la profundidad muestreada. Soja: no se fertiliza con N (inoculación).
   - P: P Bray-1 (0-20 cm) contra el umbral crítico del cultivo. Suficiencia (solo bajo umbral,
     reponer extracción), reposición (siempre la extracción) o reconstrucción (extracción + llevar
     al umbral, ~4 kg P/ha por ppm).
   - S: S-sulfatos (0-20 cm). Respuesta probable bajo 10 ppm; posible entre 10 y 15 ppm con poca MO.
   - Zn, B y K: umbrales de deficiencia para los cultivos que responden.
   Son valores de referencia: el ingeniero agrónomo puede ajustar la dosis final. */
(function (raiz) {
  // nReq: kg N/t de grano · pUmbral: ppm P Bray-1 · pExtr: kg P/t exportado en grano
  const CULTIVOS = {
    maiz: { nombre: "Maíz", nReq: 22, pUmbral: 16, pExtr: 2.8, s: 12, zn: true, b: false },
    trigo: { nombre: "Trigo", nReq: 30, pUmbral: 18, pExtr: 3.3, s: 12, zn: true, b: false },
    cebada: { nombre: "Cebada", nReq: 26, pUmbral: 16, pExtr: 3.0, s: 12, zn: true, b: false },
    sorgo: { nombre: "Sorgo", nReq: 22, pUmbral: 14, pExtr: 2.8, s: 10, zn: true, b: false },
    girasol: { nombre: "Girasol", nReq: 40, pUmbral: 14, pExtr: 5.0, s: 10, zn: false, b: true },
    soja: { nombre: "Soja", nReq: 0, pUmbral: 14, pExtr: 5.4, s: 12, zn: false, b: true },
    // Forrajeras (ganadería, tambo, porcinos): rinde en t de materia seca/ha; nReq y pExtr por t MS
    // cosechada o pastoreada, netos de lo que mineraliza el suelo en el ciclo (con el requerimiento
    // bruto, ~28 kg N/t MS, un verdeo daba >400 kg de urea). Las leguminosas (nReq 0) fijan su N.
    alfalfa: { nombre: "Alfalfa", nReq: 0, pUmbral: 20, pExtr: 2.8, s: 15, zn: false, b: true, forraje: true },
    pasturaConsociada: { nombre: "Pastura consociada (alfalfa + gramíneas)", nReq: 0, pUmbral: 18, pExtr: 2.8, s: 12, zn: false, b: true, forraje: true },
    pasturaGramineas: { nombre: "Pastura de gramíneas (festuca, agropiro, raigrás perenne)", nReq: 15, pUmbral: 15, pExtr: 2.8, s: 10, zn: false, b: false, forraje: true },
    verdeoInvierno: { nombre: "Verdeo de invierno (avena, raigrás, triticale)", nReq: 18, pUmbral: 15, pExtr: 3.0, s: 10, zn: false, b: false, forraje: true },
    verdeoVerano: { nombre: "Verdeo de verano (sorgo forrajero, moha)", nReq: 12, pUmbral: 12, pExtr: 2.5, s: 10, zn: false, b: false, forraje: true },
    maizSilaje: { nombre: "Maíz para silaje", nReq: 10, pUmbral: 16, pExtr: 2.0, s: 12, zn: true, b: false, forraje: true },
    campoNatural: { nombre: "Campo natural / promoción de raigrás", nReq: 12, pUmbral: 10, pExtr: 2.5, s: 10, zn: false, b: false, forraje: true },
  };

  // Nombres con que llega el cultivo (desplegables de cada app); el orden importa: "maíz silaje"
  // antes que "maíz", "sorgo forrajero" antes que "sorgo".
  const PATRONES_CULTIVO = [
    ["maizSilaje", /maiz.*silaje|silaje.*maiz/],
    ["verdeoVerano", /verdeo de verano|sorgo forrajero|moha/],
    ["verdeoInvierno", /verdeo|avena|raigras anual|triticale|centeno/],
    ["pasturaConsociada", /consociada|polifitica|mezcla/],
    ["alfalfa", /alfalfa/],
    ["pasturaGramineas", /festuca|agropiro|gramineas|raigras perenne|pastura/],
    ["campoNatural", /campo natural|pastizal|promocion/],
    ["maiz", /maiz/],
    ["trigo", /trigo/],
    ["cebada", /cebada/],
    ["sorgo", /sorgo/],
    ["girasol", /girasol/],
    ["soja", /soja/],
  ];

  // Fracción de P elemental (P2O5 × 0,4364) y de N de cada fuente fosforada.
  const FUENTES_P = {
    MAP: { nombre: "Fosfato monoamónico (MAP 11-52-0)", p: 0.227, n: 0.11 },
    DAP: { nombre: "Fosfato diamónico (DAP 18-46-0)", p: 0.201, n: 0.18 },
    SPT: { nombre: "Superfosfato triple (SPT 0-46-0)", p: 0.201, n: 0 },
  };
  const UREA_N = 0.46;
  const SULFATO_AMONIO = { n: 0.21, s: 0.24 };
  const YESO_S = 0.18;
  const KCL_K2O = 0.6;
  const DENSIDAD_APARENTE = 1.25; // g/cm3, suelos pampeanos francos
  const KG_P_POR_PPM = 4; // kg P/ha para subir 1 ppm de P Bray

  function numero(valor) {
    if (valor === null || valor === undefined) return null;
    const texto = String(valor).trim().replace(",", ".");
    if (!texto) return null;
    const n = Number(texto);
    return Number.isFinite(n) ? n : null;
  }

  function sinAcentos(texto) {
    return String(texto || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .trim()
      .toLowerCase();
  }

  function claveCultivo(nombre) {
    const t = sinAcentos(nombre);
    return (PATRONES_CULTIVO.find(([, patron]) => patron.test(t)) || [null])[0];
  }

  function redondear(valor, paso = 5) {
    return Math.max(0, Math.round(valor / paso) * paso);
  }

  // ppm de N-NO3 a kg N/ha para el espesor muestreado.
  function nitratosAKgHa(ppm, profundidadCm) {
    return ppm * profundidadCm * DENSIDAD_APARENTE * 0.1;
  }

  function nivel(valor, bajo, alto) {
    if (valor === null) return "Sin dato";
    if (valor < bajo) return "Bajo";
    if (valor < alto) return "Medio";
    return "Alto";
  }

  function interpretar(a) {
    const ph = numero(a.ph);
    return [
      { parametro: "pH", valor: ph, nivel: ph === null ? "Sin dato" : ph < 5.5 ? "Ácido" : ph > 8 ? "Alcalino" : ph < 6 ? "Ligeramente ácido" : "Adecuado" },
      { parametro: "Materia orgánica (%)", valor: numero(a.materiaOrganica), nivel: nivel(numero(a.materiaOrganica), 2, 3.5) },
      { parametro: "P Bray-1 (ppm)", valor: numero(a.fosforo), nivel: nivel(numero(a.fosforo), 10, 20) },
      { parametro: "N-nitratos (ppm)", valor: numero(a.nitratos), nivel: nivel(numero(a.nitratos), 8, 15) },
      { parametro: "S-sulfatos (ppm)", valor: numero(a.azufre), nivel: nivel(numero(a.azufre), 10, 15) },
      { parametro: "Potasio (ppm)", valor: numero(a.potasio), nivel: nivel(numero(a.potasio), 150, 300) },
      { parametro: "Zinc DTPA (ppm)", valor: numero(a.zinc), nivel: nivel(numero(a.zinc), 1, 2) },
      { parametro: "Boro (ppm)", valor: numero(a.boro), nivel: nivel(numero(a.boro), 0.5, 1) },
    ];
  }

  function recomendar(analisis, opciones = {}) {
    const a = analisis || {};
    const clave = claveCultivo(a.cultivo);
    const alertas = [];
    const nutrientes = [];
    const productos = [];
    const superficie = numero(opciones.superficie);

    if (!clave) {
      return {
        cultivo: a.cultivo || "",
        nutrientes,
        productos,
        alertas: [{ nivel: "error", texto: "Elegí el cultivo a fertilizar para calcular la recomendación." }],
        interpretacion: interpretar(a),
      };
    }
    const c = CULTIVOS[clave];
    const rinde = numero(a.rindeObjetivo);
    // Grano en t/ha; forrajeras en t de materia seca/ha.
    const t = c.forraje ? "t MS" : "t";
    const leguminosa = c.nReq === 0;
    if (!(rinde > 0)) {
      alertas.push({ nivel: "error", texto: `Falta el rinde objetivo (${t}/ha): sin él no se puede calcular N ni la reposición de P.` });
    }

    // --- Fósforo ---
    const p = numero(a.fosforo);
    const criterio = ["reposicion", "reconstruccion"].includes(sinAcentos(a.criterioP)) ? sinAcentos(a.criterioP) : "suficiencia";
    let dosisP = 0;
    let explicacionP = "";
    const extraccionP = rinde > 0 ? rinde * c.pExtr : 0;
    if (p === null) {
      alertas.push({ nivel: "warn", texto: "Sin dato de P Bray-1: no se calculó fósforo." });
    } else if (criterio === "reposicion") {
      dosisP = extraccionP;
      explicacionP = `Reposición de lo que ${c.forraje ? "se lleva el forraje" : "exporta el grano"}: ${rinde || 0} ${t} × ${c.pExtr} kg P/${t}.`;
    } else if (p < c.pUmbral) {
      const subir = criterio === "reconstruccion" ? (c.pUmbral - p) * KG_P_POR_PPM : 0;
      dosisP = extraccionP + subir;
      explicacionP =
        `P Bray ${p} ppm, bajo el umbral de ${c.pUmbral} ppm para ${c.nombre}: reponer extracción (${extraccionP.toFixed(0)} kg P)` +
        (subir ? ` + llevar el suelo al umbral (${(c.pUmbral - p).toFixed(1)} ppm × ${KG_P_POR_PPM} kg P = ${subir.toFixed(0)} kg P).` : ".");
    } else {
      explicacionP = `P Bray ${p} ppm, sobre el umbral de ${c.pUmbral} ppm: baja probabilidad de respuesta.`;
      if (p < c.pUmbral + 5) explicacionP += " Conviene reponer en la próxima campaña para no caer bajo el umbral.";
    }
    dosisP = redondear(dosisP, 1);
    if (p !== null) {
      nutrientes.push({ nutriente: "Fósforo (P)", dosis: dosisP, unidad: "kg P/ha", equivalente: `${(dosisP * 2.29).toFixed(0)} kg P₂O₅/ha`, explicacion: explicacionP });
    }

    const fuenteP = FUENTES_P[a.fuenteP] || FUENTES_P.MAP;
    let nAportadoPorP = 0;
    if (dosisP > 0) {
      const kg = redondear(dosisP / fuenteP.p);
      nAportadoPorP = kg * fuenteP.n;
      productos.push({ clave: FUENTES_P[a.fuenteP] ? a.fuenteP : "MAP", producto: fuenteP.nombre, kgHa: kg, momento: c.forraje ? "En la implantación o al voleo a fin de invierno (refertilización)" : "A la siembra, en la línea o incorporado", aporta: `${dosisP} kg P` + (fuenteP.n ? ` + ${nAportadoPorP.toFixed(0)} kg N` : "") });
    }

    // --- Azufre ---
    const s = numero(a.azufre);
    const mo = numero(a.materiaOrganica);
    let dosisS = 0;
    if (s === null) {
      alertas.push({ nivel: "info", texto: "Sin dato de S-sulfatos: no se evaluó azufre." });
    } else if (s < 10) {
      dosisS = c.s;
    } else if (s < 15 && (mo === null || mo < 3)) {
      dosisS = 10;
    }
    if (s !== null) {
      nutrientes.push({
        nutriente: "Azufre (S)",
        dosis: dosisS,
        unidad: "kg S/ha",
        equivalente: "",
        explicacion: dosisS
          ? `S-sulfatos ${s} ppm${s >= 10 ? ` con MO ${mo ?? "sin dato"} %` : ""}: respuesta probable a S.`
          : `S-sulfatos ${s} ppm: sin respuesta esperada.`,
      });
    }

    // --- Nitrógeno ---
    const nitratos = numero(a.nitratos);
    const profundidad = numero(a.profundidadN) || 60;
    let nSuelo = 0;
    let dosisN = 0;
    if (leguminosa) {
      nutrientes.push({
        nutriente: "Nitrógeno (N)",
        dosis: 0,
        unidad: "kg N/ha",
        equivalente: "",
        explicacion: clave === "soja"
          ? "La soja fija su N: inocular la semilla con Bradyrhizobium, no fertilizar con N."
          : "La alfalfa fija su N: inocular la semilla con Sinorhizobium en la implantación, no fertilizar con N.",
      });
    } else if (rinde > 0) {
      if (nitratos === null) {
        alertas.push({ nivel: "warn", texto: "Sin N-nitratos del suelo: la dosis de N es el requerimiento total y probablemente sobrestime. Muestrear 0-60 cm a la siembra." });
      } else {
        nSuelo = nitratosAKgHa(nitratos, profundidad);
        if (profundidad < 60) alertas.push({ nivel: "info", texto: `Nitratos muestreados a 0-${profundidad} cm: el método de balance se calibró a 0-60 cm.` });
      }
      const objetivo = rinde * c.nReq;
      dosisN = redondear(objetivo - nSuelo);
      nutrientes.push({
        nutriente: "Nitrógeno (N)",
        dosis: dosisN,
        unidad: "kg N/ha",
        equivalente: "",
        explicacion: `Objetivo ${objetivo.toFixed(0)} kg N (${rinde} ${t} × ${c.nReq} kg N/${t}) − N del suelo ${nSuelo.toFixed(0)} kg (${nitratos ?? 0} ppm a 0-${profundidad} cm).`,
      });
      if (mo !== null && mo < 2) alertas.push({ nivel: "info", texto: "MO baja (<2 %): poca mineralización en el ciclo, conviene no bajar la dosis de N." });
    }

    // S con sulfato de amonio cuando también falta N; si no (leguminosas), yeso.
    let nPendiente = Math.max(0, dosisN - nAportadoPorP);
    if (dosisS > 0) {
      if (!leguminosa && nPendiente > 0) {
        const kg = redondear(dosisS / SULFATO_AMONIO.s);
        const nAs = kg * SULFATO_AMONIO.n;
        nPendiente = Math.max(0, nPendiente - nAs);
        productos.push({ clave: "sulfatoAmonio", producto: "Sulfato de amonio (21-0-0-24S)", kgHa: kg, momento: "A la siembra o al voleo temprano", aporta: `${(kg * SULFATO_AMONIO.s).toFixed(0)} kg S + ${nAs.toFixed(0)} kg N` });
      } else {
        const kg = redondear(dosisS / YESO_S);
        productos.push({ clave: "yeso", producto: "Yeso agrícola (18 % S)", kgHa: kg, momento: c.forraje ? "Al voleo, en la implantación o a fin de invierno" : "Al voleo, antes de la siembra", aporta: `${(kg * YESO_S).toFixed(0)} kg S` });
      }
    }
    if (nPendiente > 0) {
      const kg = redondear(nPendiente / UREA_N);
      productos.push({
        clave: "urea",
        producto: "Urea (46-0-0)",
        kgHa: kg,
        momento: c.forraje
          ? kg > 220
            ? "Fraccionar: macollaje y después de cada pastoreo o corte"
            : "Macollaje o después del pastoreo / corte"
          : clave === "trigo" || clave === "cebada"
            ? "Siembra o macollaje"
            : "Siembra o V4-V6",
        aporta: `${(kg * UREA_N).toFixed(0)} kg N`,
      });
    }

    // --- Micronutrientes y K ---
    const zn = numero(a.zinc);
    if (c.zn && zn !== null && zn < 1) {
      nutrientes.push({ nutriente: "Zinc (Zn)", dosis: 1.5, unidad: "kg Zn/ha", equivalente: "", explicacion: `Zn DTPA ${zn} ppm (< 1 ppm): ${c.nombre} responde a Zn.` });
      productos.push({ clave: "zinc", producto: "Zinc (sulfato de zinc o tratamiento de semilla)", kgHa: 4, momento: "A la siembra o en la semilla", aporta: "≈1,5 kg Zn" });
    }
    const boro = numero(a.boro);
    if (c.b && boro !== null && boro < 0.5) {
      nutrientes.push({ nutriente: "Boro (B)", dosis: 1, unidad: "kg B/ha", equivalente: "", explicacion: `B ${boro} ppm (< 0,5 ppm): ${c.nombre} es sensible a deficiencia de B.` });
      productos.push({ clave: "boro", producto: "Boro foliar", kgHa: null, momento: clave === "girasol" ? "V8-V10, antes de botón floral" : c.forraje ? "Rebrote, antes de floración" : "R1-R3", aporta: "0,5-1 kg B (según marbete)" });
    }
    const k = numero(a.potasio);
    if (k !== null && k < 150) {
      nutrientes.push({ nutriente: "Potasio (K)", dosis: 60, unidad: "kg K₂O/ha", equivalente: "", explicacion: `K intercambiable ${k} ppm (< 150 ppm): deficiencia probable.` });
      productos.push({ clave: "kcl", producto: "Cloruro de potasio (0-0-60)", kgHa: redondear(60 / KCL_K2O), momento: "Al voleo, antes de la siembra", aporta: "60 kg K₂O" });
    }

    // --- Condiciones del suelo ---
    const ph = numero(a.ph);
    if (ph !== null && ph < 5.5) alertas.push({ nivel: "warn", texto: `pH ${ph}: suelo ácido. Evaluar encalado (dolomita 1-2 t/ha según CIC); la acidez limita la nodulación y la disponibilidad de P.` });
    else if (ph !== null && ph < 6 && leguminosa) alertas.push({ nivel: "info", texto: `pH ${ph}: ligeramente ácido para ${c.nombre.toLowerCase()}, vigilar nodulación${c.forraje ? " (la alfalfa rinde mejor con pH 6,5-7,5)" : ""}.` });
    if (ph !== null && ph > 8) alertas.push({ nivel: "warn", texto: `pH ${ph}: suelo alcalino. Revisar sodio (PSI) y baja disponibilidad de P y Zn.` });
    const psi = numero(a.psi);
    if (psi !== null && psi > 7) alertas.push({ nivel: "warn", texto: `PSI ${psi} %: suelo sódico. Considerar yeso para desplazar el sodio.` });
    const ce = numero(a.conductividad);
    if (ce !== null && ce > 4) alertas.push({ nivel: "warn", texto: `CE ${ce} dS/m: salinidad que reduce el rinde alcanzable; revisar el rinde objetivo.` });
    if (mo !== null && mo < 2) alertas.push({ nivel: "info", texto: "MO por debajo de 2 %: considerar cultivos de servicio y rotación con gramíneas." });

    if (superficie > 0) {
      productos.forEach((pr) => {
        pr.totalKg = pr.kgHa ? Math.round(pr.kgHa * superficie) : null;
      });
    }

    return {
      cultivo: c.nombre,
      rinde,
      superficie: superficie > 0 ? superficie : null,
      nutrientes,
      productos,
      alertas,
      interpretacion: interpretar(a),
    };
  }

  // Cómo suele estar escrito cada fertilizante en Inventario (nombre comercial o grado).
  const NOMBRES_INVENTARIO = {
    urea: /\burea\b|46-0-0/,
    MAP: /\bmap\b|monoamon|11-52-0|10-50-0/,
    DAP: /\bdap\b|diamon|18-46-0/,
    SPT: /\bspt\b|superfosfato triple|0-46-0/,
    sulfatoAmonio: /sulfato de amonio|\bsa\b|21-0-0/,
    yeso: /\byeso\b/,
    zinc: /\bzinc\b|\bzn\b/,
    boro: /\bboro\b/,
    kcl: /cloruro de potasio|\bkcl\b|0-0-60/,
  };

  // Ítems de Inventario que corresponden al producto recomendado (el primero es el mejor candidato).
  function buscarEnInventario(clave, inventario) {
    const patron = NOMBRES_INVENTARIO[clave];
    if (!patron) return [];
    return (inventario || []).filter((item) => patron.test(sinAcentos(item?.producto)));
  }

  const api = { recomendar, interpretar, claveCultivo, nitratosAKgHa, buscarEnInventario, CULTIVOS, FUENTES_P };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else raiz.PampaSuelo = api;
})(typeof window !== "undefined" ? window : globalThis);
