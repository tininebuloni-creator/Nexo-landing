/**
 * Módulo de Registro de Lluvias (Pluviometría) - Ecosistema PampaAgro
 * Incluye: Gráficos Canvas, detección de Campos/Lotes, WhatsApp, CSV y Alertas de Piso
 */
const PluviometriaModule = (() => {
  const STORAGE_KEYS = {
    PLUVIOMETROS: 'pampa_pluviometros_v1',
    REGISTROS: 'pampa_lluvias_v1'
  };

  // Umbral en mm para disparar advertencia operativa en labores
  const UMBRAL_ALERTA_MM = 15;

  // --- DETECCIÓN AUTOMÁTICA DE CAMPOS/LOTES DEL ERP ---
  function detectarCamposYLotesERP() {
    const detectados = [];
    const vistos = new Set();

    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || key.startsWith('pampa_pluv') || key.startsWith('pampa_lluv')) continue;

        const raw = localStorage.getItem(key);
        if (!raw || (!raw.startsWith('{') && !raw.startsWith('['))) continue;

        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          ['campos', 'establecimientos', 'lotes', 'potreros'].forEach(prop => {
            if (Array.isArray(parsed[prop])) {
              parsed[prop].forEach(item => {
                const nombre = item.nombre || item.codigo || item.descripcion;
                if (nombre && !vistos.has(nombre)) {
                  vistos.add(nombre);
                  detectados.push({
                    id: `erp-${prop}-${item.id || nombre}`,
                    nombre: `${prop === 'lotes' || prop === 'potreros' ? 'Lote' : 'Campo'}: ${nombre}`,
                    origen: 'ERP'
                  });
                }
              });
            }
          });
        } else if (Array.isArray(parsed) && /campo|establecimiento|lote|potrero/i.test(key)) {
          parsed.forEach(item => {
            const nombre = item.nombre || item.codigo;
            if (nombre && !vistos.has(nombre)) {
              vistos.add(nombre);
              detectados.push({
                id: `erp-${key}-${item.id || nombre}`,
                nombre: nombre,
                origen: 'ERP'
              });
            }
          });
        }
      }
    } catch (e) {}
    return detectados;
  }

  // --- PERSISTENCIA ---
  function getPluviometros() {
    const data = localStorage.getItem(STORAGE_KEYS.PLUVIOMETROS);
    let manuales = data ? JSON.parse(data) : [];

    if (manuales.length === 0) {
      manuales = [{ id: 'pluv-casco', nombre: 'Pluviómetro Casco', activo: true }];
      localStorage.setItem(STORAGE_KEYS.PLUVIOMETROS, JSON.stringify(manuales));
    }

    const delERP = detectarCamposYLotesERP();
    return [...manuales, ...delERP];
  }

  function savePluviometro(nombre) {
    if (!nombre || !nombre.trim()) return;
    const data = localStorage.getItem(STORAGE_KEYS.PLUVIOMETROS);
    const lista = data ? JSON.parse(data) : [{ id: 'pluv-casco', nombre: 'Pluviómetro Casco', activo: true }];
    lista.push({
      id: 'pluv-' + Date.now(),
      nombre: nombre.trim(),
      activo: true
    });
    localStorage.setItem(STORAGE_KEYS.PLUVIOMETROS, JSON.stringify(lista));
  }

  function getRegistros() {
    const data = localStorage.getItem(STORAGE_KEYS.REGISTROS);
    return data ? JSON.parse(data) : [];
  }

  function agregarRegistro({ pluviometroId, fecha, mm, evento, obs }) {
    const registros = getRegistros();
    registros.push({
      id: 'lluvia-' + Date.now(),
      pluviometroId,
      fecha,
      mm: parseFloat(mm) || 0,
      evento: evento || 'Lluvia',
      obs: (obs || '').trim(),
      creadoEn: new Date().toISOString()
    });
    registros.sort((a, b) => b.fecha.localeCompare(a.fecha));
    localStorage.setItem(STORAGE_KEYS.REGISTROS, JSON.stringify(registros));
    window.dispatchEvent(new CustomEvent('pampa:data-changed', { detail: { modulo: 'pluviometria' } }));
  }

  function eliminarRegistro(id) {
    const registros = getRegistros().filter(r => r.id !== id);
    localStorage.setItem(STORAGE_KEYS.REGISTROS, JSON.stringify(registros));
    window.dispatchEvent(new CustomEvent('pampa:data-changed', { detail: { modulo: 'pluviometria' } }));
  }

  // --- CÁLCULOS ---
  function calcularAcumulados(pluviometroFiltro = 'TODOS') {
    const registros = getRegistros().filter(r =>
      pluviometroFiltro === 'TODOS' ? true : r.pluviometroId === pluviometroFiltro
    );

    const hoy = new Date();
    const anioActual = hoy.getFullYear();
    const mesActual = String(hoy.getMonth() + 1).padStart(2, '0');
    const prefijoMes = `${anioActual}-${mesActual}`;
    const prefijoAnio = `${anioActual}-`;

    const anioInicioCampania = hoy.getMonth() >= 6 ? anioActual : anioActual - 1;
    const inicioCampania = `${anioInicioCampania}-07-01`;
    const finCampania = `${anioInicioCampania + 1}-06-30`;

    let acumMes = 0;
    let acumAnio = 0;
    let acumCampania = 0;

    registros.forEach(r => {
      if (r.fecha.startsWith(prefijoMes)) acumMes += r.mm;
      if (r.fecha.startsWith(prefijoAnio)) acumAnio += r.mm;
      if (r.fecha >= inicioCampania && r.fecha <= finCampania) acumCampania += r.mm;
    });

    const pluvConDatos = new Set(registros.map(r => r.pluviometroId)).size;
    const divisor = pluviometroFiltro === 'TODOS' ? Math.max(1, pluvConDatos) : 1;

    return {
      mes: (acumMes / divisor).toFixed(1),
      anio: (acumAnio / divisor).toFixed(1),
      campania: (acumCampania / divisor).toFixed(1),
      etiquetaCampania: `${String(anioInicioCampania).slice(-2)}/${String(anioInicioCampania + 1).slice(-2)}`
    };
  }

  function obtenerSerieUltimos12Meses(pluviometroFiltro = 'TODOS') {
    const registros = getRegistros().filter(r =>
      pluviometroFiltro === 'TODOS' ? true : r.pluviometroId === pluviometroFiltro
    );
    const mesesNombres = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const hoy = new Date();
    const serie = [];

    for (let i = 11; i >= 0; i--) {
      const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const prefijo = `${yyyy}-${mm}`;

      const regsMes = registros.filter(r => r.fecha.startsWith(prefijo));
      const suma = regsMes.reduce((acc, r) => acc + r.mm, 0);
      const pluvActivosMes = new Set(regsMes.map(r => r.pluviometroId)).size;
      const divisor = pluviometroFiltro === 'TODOS' ? Math.max(1, pluvActivosMes) : 1;

      serie.push({
        etiqueta: `${mesesNombres[d.getMonth()]} ${String(yyyy).slice(-2)}`,
        valor: +(suma / divisor).toFixed(1)
      });
    }
    return serie;
  }

  // --- EVALUACIÓN DE PISO / LLUVIA RECIENTE (48h) ---
  function evaluarLluviaReciente(fechaObjetivoISO) {
    const fechaRef = fechaObjetivoISO || new Date().toISOString().slice(0, 10);
    const tObjetivo = new Date(fechaRef + 'T12:00:00').getTime();
    if (isNaN(tObjetivo)) return null;

    const ms48h = 48 * 60 * 60 * 1000;
    const registros = getRegistros();
    const pluvMap = Object.fromEntries(getPluviometros().map(p => [p.id, p.nombre]));

    const recientes = registros.filter(r => {
      const tReg = new Date(r.fecha + 'T12:00:00').getTime();
      const diff = tObjetivo - tReg;
      return diff >= 0 && diff <= ms48h;
    });

    if (recientes.length === 0) return null;

    const maxRegistro = recientes.reduce((max, r) => (r.mm > max.mm ? r : max), recientes[0]);
    const total48h = recientes.reduce((acc, r) => acc + r.mm, 0);

    if (maxRegistro.mm < UMBRAL_ALERTA_MM && total48h < UMBRAL_ALERTA_MM) return null;

    return {
      mmMax: maxRegistro.mm,
      fecha: maxRegistro.fecha,
      lugar: pluvMap[maxRegistro.pluviometroId] || 'Campo',
      evento: maxRegistro.evento
    };
  }

  // --- GRÁFICO CANVAS NATIVO ---
  function dibujarGrafico(canvasId, serie) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();

    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    const padLeft = 42;
    const padRight = 16;
    const padTop = 24;
    const padBottom = 32;
    const chartW = w - padLeft - padRight;
    const chartH = h - padTop - padBottom;

    ctx.clearRect(0, 0, w, h);

    const maxVal = Math.max(100, ...serie.map(s => s.valor)) * 1.15;

    ctx.strokeStyle = '#2d3548';
    ctx.lineWidth = 1;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'right';

    for (let i = 0; i <= 4; i++) {
      const val = (maxVal / 4) * i;
      const y = padTop + chartH - (chartH * (val / maxVal));
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(w - padRight, y);
      ctx.stroke();
      ctx.fillText(Math.round(val), padLeft - 6, y + 4);
    }

    const step = chartW / serie.length;
    const barW = Math.min(34, step * 0.6);

    serie.forEach((item, idx) => {
      const x = padLeft + idx * step + (step - barW) / 2;
      const barH = (item.valor / maxVal) * chartH;
      const y = padTop + chartH - barH;

      const grad = ctx.createLinearGradient(0, y, 0, padTop + chartH);
      grad.addColorStop(0, '#3b82f6');
      grad.addColorStop(1, 'rgba(59, 130, 246, 0.25)');

      ctx.fillStyle = item.valor > 0 ? grad : 'rgba(45, 53, 72, 0.4)';
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(x, y, barW, Math.max(barH, 2), [4, 4, 0, 0]);
      } else {
        ctx.rect(x, y, barW, Math.max(barH, 2));
      }
      ctx.fill();

      if (item.valor > 0) {
        ctx.fillStyle = '#f1f5f9';
        ctx.textAlign = 'center';
        ctx.font = 'bold 11px "JetBrains Mono", monospace';
        ctx.fillText(item.valor, x + barW / 2, y - 6);
      }

      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.font = '10px "Inter", sans-serif';
      ctx.fillText(item.etiqueta, x + barW / 2, padTop + chartH + 18);
    });
  }

  // --- EXPORTACIÓN Y WHATSAPP ---
  function exportarCSV() {
    const registros = getRegistros();
    const pluvMap = Object.fromEntries(getPluviometros().map(p => [p.id, p.nombre]));

    let csv = 'Fecha;Pluviometro;Milimetros;Evento;Observaciones\n';
    registros.forEach(r => {
      const nombrePluv = pluvMap[r.pluviometroId] || r.pluviometroId;
      csv += `${r.fecha};"${nombrePluv}";${String(r.mm).replace('.', ',')};"${r.evento}";"${r.obs.replace(/"/g, '""')}"\n`;
    });

    const blob = new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pluviometria_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function generarTextoWhatsApp() {
    const registros = getRegistros().slice(0, 6);
    const pluvMap = Object.fromEntries(getPluviometros().map(p => [p.id, p.nombre]));
    const acum = calcularAcumulados('TODOS');

    let texto = `*🌧️ REPORTE DE LLUVIAS*\n`;
    texto += `• Mes actual: *${acum.mes} mm*\n`;
    texto += `• Campaña ${acum.etiquetaCampania}: *${acum.campania} mm*\n`;
    texto += `• Año calendario: *${acum.anio} mm*\n\n`;
    texto += `*Últimos registros:*\n`;

    if (registros.length === 0) {
      texto += `Sin lluvias cargadas.`;
    } else {
      registros.forEach(r => {
        const [y, m, d] = r.fecha.split('-');
        texto += `- ${d}/${m}: *${r.mm} mm* (${pluvMap[r.pluviometroId] || 'Casco'}) ${r.evento !== 'Lluvia' ? '[' + r.evento + ']' : ''}\n`;
      });
    }
    return texto;
  }

  // --- RENDERIZADO ---
  function render(containerId = 'mod-pluviometria') {
    const container = document.getElementById(containerId);
    if (!container) return;

    const pluviometros = getPluviometros();
    const filtroActual = container.dataset.filtroPluv || 'TODOS';
    const acum = calcularAcumulados(filtroActual);
    const registros = getRegistros().filter(r =>
      filtroActual === 'TODOS' ? true : r.pluviometroId === filtroActual
    );
    const pluvMap = Object.fromEntries(pluviometros.map(p => [p.id, p.nombre]));
    const hoyISO = new Date().toISOString().slice(0, 10);

    container.innerHTML = `
      <div class="card-header" style="margin-bottom: 20px; flex-wrap: wrap;">
        <div class="card-title" style="font-size: 18px;">
          <span>🌧️</span> Registro de Lluvias y Pluviometría
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center;">
          <select id="pluv-filtro" class="form-select" style="width: auto; min-width: 190px;">
            <option value="TODOS" ${filtroActual === 'TODOS' ? 'selected' : ''}>Todos los puntos (Promedio)</option>
            ${pluviometros.map(p => `<option value="${p.id}" ${filtroActual === p.id ? 'selected' : ''}>${p.nombre}</option>`).join('')}
          </select>
          <button id="btn-nuevo-pluv" type="button" class="btn">+ Pluviómetro</button>
          <button id="btn-wsp-lluvia" type="button" class="btn">📱 WhatsApp</button>
          <button id="btn-csv-lluvia" type="button" class="btn">⬇ Exportar CSV</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi blue">
          <div class="kpi-label">Acumulado Mes Actual</div>
          <div class="kpi-value">${acum.mes} <span style="font-size:14px; color:var(--text-secondary);">mm</span></div>
          <div class="kpi-sub">Mes en curso</div>
        </div>
        <div class="kpi green">
          <div class="kpi-label">Campaña Agrícola ${acum.etiquetaCampania}</div>
          <div class="kpi-value">${acum.campania} <span style="font-size:14px; color:var(--text-secondary);">mm</span></div>
          <div class="kpi-sub">1 Jul al 30 Jun</div>
        </div>
        <div class="kpi cyan">
          <div class="kpi-label">Acumulado Año Calendario</div>
          <div class="kpi-value">${acum.anio} <span style="font-size:14px; color:var(--text-secondary);">mm</span></div>
          <div class="kpi-sub">Enero a Diciembre</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">➕ Nuevo Registro Pluviométrico</div>
        </div>
        <form id="form-lluvia">
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; align-items: end;">
            <div>
              <label class="form-label">Pluviómetro / Lote</label>
              <select name="pluviometroId" class="form-select" required>
                ${pluviometros.map(p => `<option value="${p.id}">${p.nombre}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="form-label">Fecha</label>
              <input type="date" name="fecha" value="${hoyISO}" class="form-input" required>
            </div>
            <div>
              <label class="form-label">Milímetros (mm)</label>
              <input type="number" name="mm" step="0.5" min="0.5" placeholder="Ej: 24.5" class="form-input" style="font-family: var(--font-mono); font-weight: 700;" required>
            </div>
            <div>
              <label class="form-label">Tipo de Evento</label>
              <select name="evento" class="form-select">
                <option value="Lluvia">Lluvia</option>
                <option value="Llovizna">Llovizna</option>
                <option value="Granizo">Granizo</option>
              </select>
            </div>
            <div>
              <label class="form-label">Observaciones</label>
              <input type="text" name="obs" placeholder="Viento, intensidad..." class="form-input">
            </div>
            <div>
              <button type="submit" class="btn btn-primary" style="width: 100%; padding: 10px;">Guardar</button>
            </div>
          </div>
        </form>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">📊 Evolución Mensual (Últimos 12 meses · mm)</div>
        </div>
        <div style="width: 100%; height: 220px;">
          <canvas id="canvas-lluvias-12m" style="width: 100%; height: 100%; display: block;"></canvas>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">📋 Historial de Registros (${registros.length})</div>
        </div>
        <div style="overflow-x: auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Pluviómetro / Lote</th>
                <th>Registro</th>
                <th>Evento</th>
                <th>Observaciones</th>
                <th style="text-align:right;">Acción</th>
              </tr>
            </thead>
            <tbody>
              ${registros.length === 0
                ? `<tr><td colspan="6" style="text-align:center; padding:24px; color:var(--text-dim);">Sin registros de lluvia cargados.</td></tr>`
                : registros.map(r => {
                    const [y, m, d] = r.fecha.split('-');
                    return `
                      <tr>
                        <td style="font-family:var(--font-mono);">${d}/${m}/${y}</td>
                        <td style="color:var(--text-primary); font-weight:500;">${pluvMap[r.pluviometroId] || '-'}</td>
                        <td style="font-family:var(--font-mono); font-weight:700; color:var(--blue);">${r.mm} mm</td>
                        <td>${r.evento}</td>
                        <td>${r.obs || '-'}</td>
                        <td style="text-align:right;">
                          <button type="button" class="btn btn-danger btn-del-lluvia" data-id="${r.id}" style="padding:4px 8px; font-size:11px;">✕</button>
                        </td>
                      </tr>
                    `;
                  }).join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    const serie = obtenerSerieUltimos12Meses(filtroActual);
    requestAnimationFrame(() => dibujarGrafico('canvas-lluvias-12m', serie));

    container.querySelector('#form-lluvia').addEventListener('submit', e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      agregarRegistro({
        pluviometroId: fd.get('pluviometroId'),
        fecha: fd.get('fecha'),
        mm: fd.get('mm'),
        evento: fd.get('evento'),
        obs: fd.get('obs')
      });
      render(containerId);
    });

    container.querySelector('#pluv-filtro').addEventListener('change', e => {
      container.dataset.filtroPluv = e.target.value;
      render(containerId);
    });

    container.querySelector('#btn-nuevo-pluv').addEventListener('click', () => {
      const nombre = prompt('Nombre del nuevo pluviómetro (ej. Lote 4, Casco Norte):');
      if (nombre) {
        savePluviometro(nombre);
        render(containerId);
      }
    });

    container.querySelector('#btn-csv-lluvia').addEventListener('click', exportarCSV);

    container.querySelector('#btn-wsp-lluvia').addEventListener('click', () => {
      const texto = generarTextoWhatsApp();
      const url = 'https://wa.me' + encodeURIComponent(texto);
      window.open(url, '_blank');
    });

    container.querySelectorAll('.btn-del-lluvia').forEach(btn => {
      btn.addEventListener('click', () => {
        if (confirm('¿Eliminar este registro de lluvia?')) {
          eliminarRegistro(btn.dataset.id);
          render(containerId);
        }
      });
    });
  }

  // --- AUTO-ENGANCHAR CON LA NAVEGACIÓN Y ALERTAS EN MODALES DE LABOR ---
  function initIntegracionERP() {
    // 1. Navegación lateral
    document.addEventListener('click', e => {
      const navItem = e.target.closest('.nav-item');
      if (!navItem) return;

      const targetMod = navItem.dataset.module || navItem.getAttribute('data-target');
      if (targetMod === 'pluviometria' || navItem.id === 'nav-pluviometria') {
        document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
        navItem.classList.add('active');

        document.querySelectorAll('.module').forEach(m => m.classList.remove('active'));
        const modEl = document.getElementById('mod-pluviometria');
        if (modEl) {
          modEl.classList.add('active');
          render('mod-pluviometria');
        }
      }
    });

    // 2. Alerta automática de piso en modales de Siembra, Aplicación, Cosecha o Labor
    const verificarModalLabor = (modalEl) => {
      if (!modalEl || !modalEl.classList.contains('active')) return;
      const titulo = (modalEl.querySelector('.modal-header')?.textContent || '').toLowerCase();
      if (!/siembra|aplicaci|pulveriz|cosecha|labor|fertiliz/.test(titulo)) return;

      const body = modalEl.querySelector('.modal-body');
      if (!body) return;

      const inputFecha = body.querySelector('input[type="date"]');
      const fechaVal = inputFecha ? inputFecha.value : new Date().toISOString().slice(0, 10);

      const renderBanner = (f) => {
        let banner = body.querySelector('#alerta-piso-lluvia');
        const alerta = evaluarLluviaReciente(f);
        if (!alerta) {
          if (banner) banner.remove();
          return;
        }
        if (!banner) {
          banner = document.createElement('div');
          banner.id = 'alerta-piso-lluvia';
          banner.style.cssText = 'background:rgba(245,158,11,0.15); border:1px solid var(--green); color:var(--text-primary); padding:10px 12px; border-radius:6px; margin-bottom:14px; font-size:12px; display:flex; gap:8px; align-items:center;';
          body.prepend(banner);
        }
        const [y, m, d] = alerta.fecha.split('-');
        banner.innerHTML = `<span style="font-size:16px;">⚠️</span><div><strong>Alerta de piso / humedad:</strong> Se registraron <strong>${alerta.mmMax} mm</strong> (${alerta.evento}) el ${d}/${m}/${y} en <em>${alerta.lugar}</em>. Verificar transitabilidad y condiciones de aplicación.</div>`;
      };

      renderBanner(fechaVal);
      if (inputFecha && !inputFecha.dataset.pluvListener) {
        inputFecha.dataset.pluvListener = '1';
        inputFecha.addEventListener('change', e => renderBanner(e.target.value));
      }
    };

    const observer = new MutationObserver(mutations => {
      mutations.forEach(m => {
        if (m.target.classList && m.target.classList.contains('modal-overlay')) {
          verificarModalLabor(m.target);
        }
      });
    });

    document.querySelectorAll('.modal-overlay').forEach(ov => {
      observer.observe(ov, { attributes: true, attributeFilter: ['class'] });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initIntegracionERP);
  } else {
    initIntegracionERP();
  }

  return { render, calcularAcumulados, getRegistros, evaluarLluviaReciente };
})();
