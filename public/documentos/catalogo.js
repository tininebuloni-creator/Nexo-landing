(function () {
  // 1. LISTA FÁCIL DE EDITAR:
  // - Solo pon el nombre exacto del archivo PDF.
  // - Si quieres un título personalizado, agrégalo en "titulo". Si lo dejas vacío o no lo pones,
  //   el script lo genera solo limpiando los números y guiones del nombre del archivo.
  const ARCHIVOS = {
    principal: [
      { archivo: "00-catalogo-general-pampa-n-erp-v2.pdf", titulo: "Catálogo General Pampa N ERP", paginas: "Catálogo completo" }
    ],
    generales: [
      { archivo: "01-instalacion-escritorio-moviles-v2.pdf", titulo: "01. Instalación Escritorio y Móviles" },
      { archivo: "02-sincronizacion-self-hosted-v2.pdf", titulo: "02. Sincronización Self-Hosted" },
      { archivo: "03-configuracion-arca-senasa-v4.pdf", titulo: "03. Configuración ARCA y SENASA" },
      { archivo: "04-configuracion-ia-mensajes-voz-v2.pdf", titulo: "04. Configuración IA y Mensajes de Voz" }
    ],
    especificas: [
      { archivo: "05-pampa-agricola-v2.pdf", titulo: "05. Pampa Agrícola" },
      { archivo: "06-pampa-agropecuario-v2.pdf", titulo: "06. Pampa Agropecuario" },
      { archivo: "07-pampa-ganaderia-v2.pdf", titulo: "07. Pampa Ganadería" },
      { archivo: "08-pampa-tambo-v2.pdf", titulo: "08. Pampa Tambo" },
      { archivo: "09-pampa-porcinos-v2.pdf", titulo: "09. Pampa Porcinos" },
      { archivo: "10-pampa-pbp-v2.pdf", titulo: "10. Pampa PBP" },
      { archivo: "11-pampa-precision-v2.pdf", titulo: "11. Pampa Precisión" },
      { archivo: "12-pampa-topografia-v2.pdf", titulo: "12. Pampa Topografía" },
      { archivo: "13-pampa-fiscal-v2.pdf", titulo: "13. Pampa Fiscal" },
      { archivo: "14-pampa-coop-v2.pdf", titulo: "14. Pampa Coop" },
      { archivo: "15-pampa-hidroponia-v2.pdf", titulo: "15. Pampa Hidroponía" },
      { archivo: "16-pampa-biogas-v2.pdf", titulo: "16. Pampa Biogás" }
    ]
  };

  // Función auxiliar: si no escribes "titulo", lo arma solo desde el nombre del PDF
  function formatearTitulo(nombreArchivo) {
    return nombreArchivo
      .replace(/\.pdf$/i, "")
      .replace(/-v\d+$/i, "")
      .replace(/^(\d+)-/, "$1. ")
      .replace(/-/g, " ")
      .replace(/\b\w/g, (letra) => letra.toUpperCase());
  }

  function mapearGrupo(lista, carpeta, categoriaEtiqueta, subtituloDefecto) {
    return lista.map((item) => {
      const esTexto = typeof item === "string";
      const archivo = esTexto ? item : item.archivo;
      const ruta = carpeta ? `documentos/${carpeta}/${archivo}` : `documentos/${archivo}`;

      return {
        title: (!esTexto && item.titulo) ? item.titulo : formatearTitulo(archivo),
        category: categoriaEtiqueta,
        pages: (!esTexto && item.paginas) ? item.paginas : subtituloDefecto,
        file: ruta,
        filename: archivo
      };
    });
  }

  // Genera la variable exacta que lee tu visor en index.html
  window.DOCUMENTOS_BIBLIOTECA = [
    ...mapearGrupo(ARCHIVOS.principal, "", "General", "Catálogo completo"),
    ...mapearGrupo(ARCHIVOS.generales, "generales", "General", "Guía general"),
    ...mapearGrupo(ARCHIVOS.especificas, "especificas", "Específica", "Guía específica")
  ];
})();
