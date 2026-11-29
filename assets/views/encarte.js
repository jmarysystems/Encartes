// Detalhe do encarte: produtos com estoque por loja, filtros, importação e impressão.
import { sb, listar, criar, atualizar, excluir } from '../api.js?v=20261129f';
import * as ui from '../ui.js?v=20261129f';
import { statusDoEncarte } from './encartes.js?v=20261129f';

const separar = (loja) => {
  const nome = loja.nome || '';
  const partes = nome.split(' - ');
  if (partes.length > 1) {
    return { codigo: partes[0].trim(), cidade: partes.slice(1).join(' - ').trim() };
  }
  return { codigo: nome, cidade: loja.nome_fantasia || '' };
};

const numero = (v) => {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

const moedaNumero = (v) => (Number(v) || 0).toLocaleString('pt-BR', {
  minimumFractionDigits: 3, maximumFractionDigits: 3,
});

const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', {
  style: 'currency', currency: 'BRL',
});

export async function render(raiz, ctx, encarteId) {
  const [encarte] = await listar('encartes', { eq: { id: encarteId } });
  if (!encarte) {
    raiz.innerHTML = `<div class="cartao">${ui.vazio('Encarte não encontrado.')}</div>`;
    return;
  }

  ctx.setTitulo(encarte.codigo);

  const podeEditar = ctx.pode('encarte', 'editar') || ctx.pode('encarte', 'cadastrar');
  const podeExcluir = ctx.pode('encarte', 'excluir');

  const lojas = await listar('arm_lojas', { ordem: 'nome' });
  const colunas = lojas.map((l) => ({ ...l, ...separar(l) }));

  let itens = [];
  const ativos = new Map();   // produto_id -> ativo
  let termo = '';
  let campo = 'todos';
  let situacao = 'todos';
  let ordenar = 'sku';
  let ocupado = false;

  const st = statusDoEncarte(encarte);

  raiz.innerHTML = `
    <div class="cartao">
      <div class="cartao-topo">
        <div>
          <h2>${ui.esc(encarte.nome)} ${ui.badge(st.texto, st.cor)}</h2>
          <p class="sub">${ui.esc(encarte.codigo)} · de ${
            encarte.data_inicial ? ui.dataBR(encarte.data_inicial) : '—'} a ${
            encarte.data_final ? ui.dataBR(encarte.data_final) : '—'}</p>
        </div>
        <div class="linha-acoes">
          ${podeEditar ? '<button type="button" class="botao-pequeno" id="adicionar">Adicionar item</button>' : ''}
          ${podeEditar ? '<button type="button" class="botao-pequeno" id="importar">Importar lista</button>' : ''}
          ${podeExcluir ? '<button type="button" class="botao-pequeno botao-perigo" id="excluir">Excluir</button>' : ''}
          <a class="botao-pequeno" href="#/encartes">Voltar</a>
        </div>
      </div>

      <input type="file" id="arquivo" accept=".xlsx,.xls,.csv,.tsv,.txt" hidden>
    </div>

    <div class="cartao" style="margin-bottom:16px">
      <div class="grade grade-3" style="max-width:1200px">
        <label class="campo"><span>Filtrar</span>
          <input type="search" id="filtro" placeholder="SKU, EAN ou descrição"></label>
        <label class="campo"><span>Situação</span>
          <select id="situacao">
            <option value="todos" selected>Todos</option>
            <option value="ativo">Produtos ativos</option>
            <option value="inativo">Produtos inativos</option>
          </select></label>
        <label class="campo"><span>Consultar por</span>
          <select id="campo">
            <option value="todos" selected>Nenhum (todos os campos)</option>
            <option value="sku">SKU</option>
            <option value="ean">EAN</option>
            <option value="descricao">Descrição</option>
          </select></label>
        <label class="campo"><span>Ordenar por</span>
          <select id="ordenar">
            <option value="sku" selected>SKU</option>
            <option value="descricao">Descrição</option>
            <option value="total">Total do item</option>
            ${colunas.map((c) => `<option value="${ui.esc(c.id)}">${
              ui.esc(c.codigo)} — maior estoque primeiro</option>`).join('')}
          </select></label>
      </div>
    </div>

    <div class="cartao">
      <div class="cartao-topo">
        <h2>Produtos do encarte</h2>
        <div class="linha-acoes">
          <span class="sub" id="resumo"></span>
          <button type="button" class="botao-pequeno" id="imprimir">Imprimir relatório</button>
          <button type="button" class="botao-pequeno" id="exportar">Exportar Excel</button>
        </div>
      </div>
      <div id="tabela"></div>
    </div>`;

  const alvo = raiz.querySelector('#tabela');
  const resumo = raiz.querySelector('#resumo');
  const botaoImprimir = raiz.querySelector('#imprimir');
  const botaoExportar = raiz.querySelector('#exportar');
  const filtro = raiz.querySelector('#filtro');
  const situacaoSelect = raiz.querySelector('#situacao');
  const campoSelect = raiz.querySelector('#campo');
  const ordenarSelect = raiz.querySelector('#ordenar');

  // ---------------------------------------------------------------- dados
  async function carregarItens() {
    itens = await listar('encarte_itens', {
      eq: { encarte_id: encarte.id }, ordem: 'sku',
    });

    ativos.clear();
    const ids = itens.map((i) => i.produto_id).filter(Boolean);
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await sb.from('produtos')
        .select('id, ativo').in('id', ids.slice(i, i + 200));
      for (const p of data || []) ativos.set(p.id, p.ativo !== false);
    }
  }

  function totalDoItem(item) {
    return colunas.reduce((s, c) => s + (Number(item.estoques?.[c.id]) || 0), 0);
  }

  function filtrados() {
    const t = termo.toLowerCase();

    const lista = itens.filter((i) => {
      if (situacao !== 'todos' && i.produto_id) {
        const ativo = ativos.get(i.produto_id) !== false;
        if (situacao === 'ativo' && !ativo) return false;
        if (situacao === 'inativo' && ativo) return false;
      }
      if (!t) return true;
      if (campo === 'sku') return String(i.sku || '').toLowerCase() === t;
      if (campo === 'ean') return String(i.ean || '').toLowerCase() === t;
      if (campo === 'descricao') return String(i.descricao || '').toLowerCase().includes(t);
      return `${i.sku || ''} ${i.ean || ''} ${i.descricao || ''}`.toLowerCase().includes(t);
    });

    const ordenadores = {
      sku: (a, b) => String(a.sku).localeCompare(String(b.sku)),
      descricao: (a, b) => String(a.descricao || '').localeCompare(String(b.descricao || '')),
      total: (a, b) => totalDoItem(b) - totalDoItem(a),
    };

    if (ordenadores[ordenar]) return lista.sort(ordenadores[ordenar]);
    return lista.sort((a, b) => (Number(b.estoques?.[ordenar]) || 0)
      - (Number(a.estoques?.[ordenar]) || 0));
  }

  function desenhar() {
    const lista = filtrados();
    resumo.textContent = `${ui.num(lista.length, 0)} de ${ui.num(itens.length, 0)} produto(s)`;

    if (!lista.length) {
      alvo.innerHTML = ui.vazio(itens.length
        ? 'Nenhum produto encontrado com esse filtro.'
        : 'Nenhum produto neste encarte. Use "Adicionar item" ou "Importar lista".');
      return;
    }

    const totais = colunas.map((c) => lista.reduce(
      (s, i) => s + (Number(i.estoques?.[c.id]) || 0), 0));
    const totalGeral = totais.reduce((s, v) => s + v, 0);

    alvo.innerHTML = `
      <div class="tabela-rolagem"><table>
        <thead>
          <tr>
            <th rowspan="2">SKU</th>
            <th rowspan="2">EAN</th>
            <th rowspan="2">Descrição</th>
            <th rowspan="2">Un.</th>
            <th rowspan="2" class="num">Preço de venda</th>
            ${colunas.map((c) => `<th class="num ${c.id === ordenar ? 'ordenado' : ''}">${
              ui.esc(c.codigo)}<br><span class="sub">${ui.esc(c.cidade)}</span></th>`).join('')}
            <th rowspan="2" class="num">Total</th>
            <th rowspan="2"></th>
          </tr>
          <tr>${colunas.map(() => '<th class="num sub">ESTOQUE</th>').join('')}</tr>
        </thead>
        <tbody>
          ${lista.map((i) => {
            const total = totalDoItem(i);
            return `<tr>
              <td class="mono">${ui.esc(i.sku)}</td>
              <td class="mono">${ui.esc(i.ean || '—')}</td>
              <td>${ui.esc(i.descricao || '')}</td>
              <td>${ui.esc(i.unidade || '')}</td>
              <td class="num">${podeEditar
                ? `<button type="button" class="botao-pequeno"
                     data-preco="${ui.esc(i.id)}">${moeda(i.preco_venda)}</button>`
                : moeda(i.preco_venda)}</td>
              ${colunas.map((c) => {
                const v = Number(i.estoques?.[c.id]) || 0;
                return `<td class="num">${podeEditar
                  ? `<button type="button" class="botao-pequeno"
                       data-celula="${ui.esc(i.id)}|${ui.esc(c.id)}">${ui.num(v, 3)}</button>`
                  : ui.num(v, 3)}</td>`;
              }).join('')}
              <td class="num forte">${ui.num(total, 3)}</td>
              <td class="acoes">${podeEditar
                ? `<button type="button" class="botao-pequeno botao-perigo"
                     data-remover="${ui.esc(i.id)}">Remover</button>` : ''}</td>
            </tr>`;
          }).join('')}
        </tbody>
        <tfoot><tr>
          <th colspan="5" class="num">Total (${lista.length} itens)</th>
          ${totais.map((v) => `<th class="num">${ui.num(v, 3)}</th>`).join('')}
          <th class="num">${ui.num(totalGeral, 3)}</th>
          <th></th>
        </tr></tfoot>
      </table></div>`;

    ligar();
  }

  function ligar() {
    for (const b of alvo.querySelectorAll('[data-preco]')) {
      b.addEventListener('click', () => {
        const item = itens.find((i) => i.id === b.dataset.preco);
        if (!item) return;

        const { fechar, corpo } = ui.modal({
          titulo: `Preço de venda — ${item.sku}`,
          largura: '460px',
          corpo: `
            <p class="sub">${ui.esc(item.descricao || '')}</p>
            <label class="campo"><span>Preço de venda (R$)</span>
              <input id="preco" type="number" step="0.01" autofocus
                     value="${Number(item.preco_venda) || 0}"></label>
            <div class="linha-acoes" style="margin-top:12px">
              <button type="button" class="botao-primario" id="salvar">Salvar</button>
              <button type="button" id="cancelar">Cancelar</button>
            </div>`,
        });

        corpo.querySelector('#cancelar').addEventListener('click', fechar);
        corpo.querySelector('#salvar').addEventListener('click', async () => {
          const valor = Number(corpo.querySelector('#preco').value) || 0;
          try {
            await atualizar('encarte_itens', item.id, { preco_venda: valor });
            item.preco_venda = valor;
            fechar();
            desenhar();
          } catch (erro) { ui.toast(erro.message, 'erro'); }
        });
      });
    }

    for (const b of alvo.querySelectorAll('[data-celula]')) {
      b.addEventListener('click', () => {
        const [itemId, lojaId] = b.dataset.celula.split('|');
        const item = itens.find((i) => i.id === itemId);
        const loja = colunas.find((c) => c.id === lojaId);
        if (!item || !loja) return;

        const { fechar, corpo } = ui.modal({
          titulo: `${loja.codigo} — ${item.sku}`,
          largura: '460px',
          corpo: `
            <p class="sub">${ui.esc(item.descricao || '')}</p>
            <label class="campo"><span>Estoque</span>
              <input id="valor" type="number" step="0.001" autofocus
                     value="${Number(item.estoques?.[lojaId]) || 0}"></label>
            <div class="linha-acoes" style="margin-top:12px">
              <button type="button" class="botao-primario" id="salvar">Salvar</button>
              <button type="button" id="cancelar">Cancelar</button>
            </div>`,
        });

        corpo.querySelector('#cancelar').addEventListener('click', fechar);
        corpo.querySelector('#salvar').addEventListener('click', async () => {
          const valor = Number(corpo.querySelector('#valor').value) || 0;
          const estoques = { ...(item.estoques || {}), [lojaId]: valor };
          try {
            await atualizar('encarte_itens', item.id, { estoques });
            item.estoques = estoques;
            fechar();
            desenhar();
          } catch (erro) { ui.toast(erro.message, 'erro'); }
        });
      });
    }

    for (const b of alvo.querySelectorAll('[data-remover]')) {
      b.addEventListener('click', async () => {
        if (!window.confirm('Remover este produto do encarte?')) return;
        try {
          await excluir('encarte_itens', b.dataset.remover);
          itens = itens.filter((i) => i.id !== b.dataset.remover);
          desenhar();
          ui.toast('Produto removido.');
        } catch (erro) { ui.toast(erro.message, 'erro'); }
      });
    }
  }

  // ---------------------------------------------------------------- imprimir
  function statusDe(estoques) {
    const zeros = [];
    const baixos = [];
    let total = 0;
    let maior = 0;
    let indiceMaior = 0;

    estoques.forEach((v, i) => {
      total += v;
      if (v === 0) zeros.push(i);
      else if (v <= 15) baixos.push(i);
      if (v > maior) { maior = v; indiceMaior = i; }
    });

    const rot = (i) => `L${String(i + 1).padStart(2, '0')}`;

    if (zeros.length) {
      return { texto: `Ruptura ${zeros.map(rot).join(' / ')}`
        + (baixos.length ? ` / Baixo ${baixos.map(rot).join('-')}` : ''), cor: 'vermelho' };
    }
    if (baixos.length) return { texto: `Repor ${baixos.map(rot).join(' / ')}`, cor: 'laranja' };
    if (total > 0 && maior / total >= 0.6) {
      return { texto: `Concentrado na ${rot(indiceMaior)}`, cor: 'amarelo' };
    }
    if (maior >= 8000) return { texto: 'Maior Volume da Rede', cor: 'verde' };
    return { texto: 'Abastecimento Normal', cor: 'verde' };
  }

  async function imprimir() {
    if (ocupado) return;
    ocupado = true;
    botaoImprimir.disabled = true;

    try {
      const lista = filtrados();
      if (!lista.length) { ui.toast('Nada para imprimir.', 'erro'); return; }

      const totaisLoja = colunas.map((c) => lista.reduce(
        (s, i) => s + (Number(i.estoques?.[c.id]) || 0), 0));
      const volume = totaisLoja.reduce((s, v) => s + v, 0);
      const indiceMaior = totaisLoja.indexOf(Math.max(...totaisLoja));
      const participacao = volume ? (totaisLoja[indiceMaior] / volume) * 100 : 0;

      const rupturas = [];
      const baixos = [];
      for (const i of lista) {
        i.estoques && colunas.forEach((c, idx) => {
          const v = Number(i.estoques[c.id]) || 0;
          if (v === 0) rupturas.push(`${i.sku} (${c.codigo})`);
          else if (v <= 15) baixos.push(i.sku);
        });
      }

      const linhas = lista.map((i) => {
        const estoques = colunas.map((c) => Number(i.estoques?.[c.id]) || 0);
        const total = estoques.reduce((s, v) => s + v, 0);
        const status = statusDe(estoques);
        return `<tr>
          <td class="mono">${i.sku}</td>
          <td class="mono">${i.ean || ''}</td>
          <td>${i.descricao || ''}</td>
          <td>${i.unidade || ''}</td>
          <td class="num">${moeda(i.preco_venda)}</td>
          ${estoques.map((v) => `<td class="num ${
            v === 0 ? 'zero' : v <= 15 ? 'baixo' : ''}">${moedaNumero(v)}</td>`).join('')}
          <td class="num forte">${moedaNumero(total)}</td>
          <td><span class="tag ${status.cor}">${status.texto}</span></td>
        </tr>`;
      }).join('');

      const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Relatório do Encarte — ${encarte.nome}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;padding:24px 26px;font-family:"Segoe UI",Arial,sans-serif;color:#111827;
       font-size:11px}
  h1{font-size:20px;margin:0 0 4px;color:#0f2744}
  .sub{color:#6b7280;font-size:10px;font-weight:400}
  .topo{display:flex;justify-content:space-between;align-items:flex-start;
        border-bottom:2px solid #0f2744;padding-bottom:10px;margin-bottom:14px}
  .topo .direita{text-align:right;font-size:10px;color:#374151;line-height:1.5}
  .cards{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px}
  .card{border:1px solid #e5e7eb;border-top:3px solid #9ca3af;border-radius:6px;padding:8px 10px}
  .card.azul{border-top-color:#1d4ed8}.card.verde{border-top-color:#15803d}
  .card.vermelho{border-top-color:#b3261e}.card.laranja{border-top-color:#c2410c}
  .card .rot{font-size:8.5px;letter-spacing:.6px;color:#6b7280;text-transform:uppercase}
  .card .val{font-size:17px;font-weight:700;margin:3px 0 2px;color:#0f2744}
  .card .obs{font-size:8.5px;color:#6b7280;line-height:1.35}
  h2{font-size:11px;margin:0 0 8px;color:#0f2744;text-transform:uppercase;letter-spacing:.5px}
  table{width:100%;border-collapse:collapse}
  th,td{border:1px solid #d1d5db;padding:4px 6px;text-align:left}
  th{background:#0f2744;color:#fff;font-size:8.5px;text-transform:uppercase;letter-spacing:.4px}
  th .sub{color:#c7d2fe;font-size:7.5px}
  td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
  td.mono{font-family:ui-monospace,Consolas,monospace}
  td.zero{color:#b3261e;font-weight:700;background:#fdecea}
  td.baixo{color:#b45309;font-weight:700;background:#fef3c7}
  td.forte{font-weight:700;background:#f3f4f6}
  .tag{display:inline-block;padding:2px 6px;border-radius:4px;font-size:8px;font-weight:600}
  .tag.vermelho{background:#fdecea;color:#b3261e}
  .tag.laranja{background:#ffedd5;color:#b45309}
  .tag.amarelo{background:#fef9c3;color:#854d0e}
  .tag.verde{background:#dcfce7;color:#15803d}
  tr.subtotal td{background:#e5e7eb;font-weight:700;text-transform:uppercase;font-size:8.5px}
  .rodape{margin-top:10px;font-size:8.5px;color:#6b7280}
  @page{size:A4 landscape;margin:10mm}
</style></head>
<body>
  <div class="topo">
    <div>
      <h1>Relatório do Encarte — ${encarte.nome}</h1>
      <div class="sub">${encarte.codigo} · ${ui.dataBR(encarte.data_inicial)} a ${
        ui.dataBR(encarte.data_final)} · ${escTexto(st.texto)}${
        termo ? ` · Filtro: “${escTexto(termo)}”` : ''}</div>
    </div>
    <div class="direita">Emissão: <strong>${
      new Date().toLocaleDateString('pt-BR')}</strong><br>
      Base: ${lista.length} produtos</div>
  </div>

  <div class="cards">
    <div class="card azul"><div class="rot">Volume total</div>
      <div class="val">${moedaNumero(volume)} un.</div>
      <div class="obs">Distribuído entre ${colunas.length} estabelecimentos</div></div>
    <div class="card verde"><div class="rot">Maior concentração</div>
      <div class="val">${colunas[indiceMaior]?.codigo || '—'} (${
        participacao.toFixed(1).replace('.', ',')}%)</div>
      <div class="obs">${moedaNumero(totaisLoja[indiceMaior])} un.</div></div>
    <div class="card vermelho"><div class="rot">Ruptura (zero)</div>
      <div class="val">${rupturas.length} ocorrência(s)</div>
      <div class="obs">${rupturas.slice(0, 4).join(' • ') || 'Nenhuma'}</div></div>
    <div class="card laranja"><div class="rot">Estoque baixo (≤ 15)</div>
      <div class="val">${baixos.length} ocorrência(s)</div>
      <div class="obs">Risco de falta</div></div>
  </div>

  <h2>Produtos do encarte e estoque por loja</h2>
  <table>
    <thead><tr>
      <th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th>
      <th class="num">Preço de venda</th>
      ${colunas.map((c) => `<th class="num">${c.codigo}<br><span class="sub">${
        c.cidade}</span></th>`).join('')}
      <th class="num">Total</th><th>Status</th>
    </tr></thead>
    <tbody>${linhas}</tbody>
    <tfoot><tr class="subtotal">
      <td colspan="5">Subtotal por estabelecimento (${lista.length} SKUs)</td>
      ${totaisLoja.map((v) => `<td class="num">${moedaNumero(v)}</td>`).join('')}
      <td class="num">${moedaNumero(volume)}</td><td></td>
    </tr></tfoot>
  </table>

  <div class="rodape">Documento gerado pelo sistema Encartes em ${
    new Date().toLocaleString('pt-BR')}.</div>

  <script>window.onload = function () { window.print(); };<\/script>
</body></html>`;

      const janela = window.open('', '_blank');
      if (!janela) { ui.toast('Libere pop-ups para imprimir.', 'erro'); return; }
      janela.document.write(html);
      janela.document.close();
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      ocupado = false;
      botaoImprimir.disabled = false;
    }
  }

  function escTexto(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------------------------------------------------------------- excel
  async function exportar() {
    if (ocupado) return;
    ocupado = true;
    botaoExportar.disabled = true;

    try {
      const lista = filtrados();
      if (!lista.length) { ui.toast('Nada para exportar.', 'erro'); return; }

      const dados = [['SKU', 'EAN', 'Descrição', 'Un.', 'Preço de venda',
        ...colunas.map((c) => `${c.codigo} - ${c.cidade}`), 'Total']];

      for (const i of lista) {
        const estoques = colunas.map((c) => Number(i.estoques?.[c.id]) || 0);
        dados.push([i.sku, i.ean || '', i.descricao || '', i.unidade || '',
          Number(i.preco_venda) || 0,
          ...estoques, estoques.reduce((s, v) => s + v, 0)]);
      }

      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
      const planilha = XLSX.utils.aoa_to_sheet(dados);
      planilha['!cols'] = [
        { wch: 12 }, { wch: 16 }, { wch: 48 }, { wch: 6 }, { wch: 14 },
        ...colunas.map(() => ({ wch: 18 })), { wch: 14 },
      ];

      const livro = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(livro, planilha, 'Encarte');

      const bytes = XLSX.write(livro, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `encarte-${encarte.codigo}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);

      ui.toast(`${lista.length} produto(s) exportado(s).`);
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      ocupado = false;
      botaoExportar.disabled = false;
    }
  }

  // ---------------------------------------------------------------- eventos
  let temporizador = null;
  filtro.addEventListener('input', () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      termo = filtro.value.trim();
      desenhar();
    }, 250);
  });

  situacaoSelect.addEventListener('change', () => {
    situacao = situacaoSelect.value;
    desenhar();
  });

  campoSelect.addEventListener('change', () => {
    campo = campoSelect.value;
    desenhar();
  });

  ordenarSelect.addEventListener('change', () => {
    ordenar = ordenarSelect.value;
    desenhar();
  });

  botaoImprimir.addEventListener('click', imprimir);
  botaoExportar.addEventListener('click', exportar);

  // ---------------------------------------------------------------- adicionar
  raiz.querySelector('#adicionar')?.addEventListener('click', () => {
    const existentes = new Set(itens.map((i) => i.sku));
    let escolhido = null;

    const { fechar, corpo } = ui.modal({
      titulo: 'Adicionar item ao encarte',
      largura: '720px',
      corpo: `
        <label class="campo"><span>Pesquisar produto (SKU, EAN ou descrição)</span>
          <input type="search" id="busca" autofocus placeholder="digite para procurar"></label>
        <div id="resultados" style="max-height:280px;overflow:auto;margin-top:8px"></div>
        <div class="sub" id="selecionado" style="margin-top:8px"></div>

        <div class="grade grade-2" style="margin-top:12px">
          <label class="campo"><span>Preço de venda (R$)</span>
            <input id="preco" type="number" step="0.01" value="0"></label>
        </div>

        <div class="grade grade-2" style="margin-top:6px">
          ${colunas.map((c) => `<label class="campo"><span>${ui.esc(c.codigo)} — ${
            ui.esc(c.cidade)}</span>
            <input id="estoque-${ui.esc(c.id)}" type="number" step="0.001" value="0"></label>`).join('')}
        </div>

        <div class="linha-acoes" style="margin-top:12px">
          <button type="button" class="botao-primario" id="ok" disabled>Adicionar</button>
          <button type="button" id="cancelar">Cancelar</button>
        </div>`,
    });

    const busca = corpo.querySelector('#busca');
    const resultados = corpo.querySelector('#resultados');
    const selecionado = corpo.querySelector('#selecionado');
    const botaoOk = corpo.querySelector('#ok');
    let t = null;

    async function procurar(termoBusca) {
      const texto = termoBusca.trim();
      if (texto.length < 2) {
        resultados.innerHTML = '<p class="sub">Digite ao menos 2 caracteres.</p>';
        return;
      }

      resultados.innerHTML = '<p class="sub">Procurando…</p>';
      try {
        const achados = await listar('produtos', {
          select: 'id, sku, ean, descricao, unidade',
          busca: texto, ordem: 'sku', limite: 25,
        });
        const livres = achados.filter((p) => !existentes.has(p.sku));

        if (!livres.length) {
          resultados.innerHTML = '<p class="sub">Nenhum produto encontrado (ou já está no encarte).</p>';
          return;
        }

        resultados.innerHTML = `<div class="tabela-rolagem"><table>
          <thead><tr><th>SKU</th><th>EAN</th><th>Descrição</th><th></th></tr></thead>
          <tbody>${livres.map((p) => `<tr>
            <td class="mono">${ui.esc(p.sku || '')}</td>
            <td class="mono">${ui.esc(p.ean || '—')}</td>
            <td>${ui.esc(p.descricao || '')}</td>
            <td><button type="button" class="botao-pequeno"
                  data-escolher="${ui.esc(p.id)}">Selecionar</button></td>
          </tr>`).join('')}</tbody>
        </table></div>`;

        for (const b of resultados.querySelectorAll('[data-escolher]')) {
          b.addEventListener('click', () => {
            escolhido = livres.find((p) => p.id === b.dataset.escolher);
            selecionado.innerHTML = escolhido
              ? `<strong>Selecionado:</strong> ${ui.esc(escolhido.sku)} — ${ui.esc(escolhido.descricao)}`
              : '';
            botaoOk.disabled = !escolhido;
          });
        }
      } catch (erro) {
        resultados.innerHTML = `<p class="sub">${ui.esc(erro.message)}</p>`;
      }
    }

    busca.addEventListener('input', () => {
      botaoOk.disabled = true;
      selecionado.innerHTML = '';
      escolhido = null;
      clearTimeout(t);
      t = setTimeout(() => procurar(busca.value), 350);
    });

    corpo.querySelector('#cancelar').addEventListener('click', fechar);
    botaoOk.addEventListener('click', async () => {
      if (!escolhido) return ui.toast('Escolha um produto.', 'erro');
      botaoOk.disabled = true;
      try {
        const estoques = {};
        for (const c of colunas) {
          const campo = corpo.querySelector(`#estoque-${c.id}`);
          estoques[c.id] = campo ? Number(campo.value) || 0 : 0;
        }
        const preco = Number(corpo.querySelector('#preco').value) || 0;

        await criar('encarte_itens', {
          encarte_id: encarte.id,
          produto_id: escolhido.id,
          sku: escolhido.sku,
          ean: escolhido.ean || null,
          descricao: escolhido.descricao || null,
          unidade: escolhido.unidade || null,
          estoques,
          preco_venda: preco,
        });
        fechar();
        ui.toast('Produto adicionado ao encarte.');
        await carregarItens();
        desenhar();
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botaoOk.disabled = false;
      }
    });
  });

  // ---------------------------------------------------------------- importar
  const campoArquivo = raiz.querySelector('#arquivo');
  let modoImportacao = 'padrao';   // padrao | cadastro

  raiz.querySelector('#importar')?.addEventListener('click', () => {
    const cabecalhosLojas = colunas.map((c) => `<th style="padding:8px 12px;
        text-align:center;font-weight:600;color:#374151;border-bottom:1px solid #e5e7eb">
        ${ui.esc(c.codigo)}<br>
        <span style="font-weight:400;color:#6b7280">${ui.esc(c.cidade)}</span></th>`).join('');

    const subLojas = colunas.map(() => `<th style="padding:6px 12px;text-align:center;
        font-weight:400;color:#6b7280;border-bottom:1px solid #e5e7eb">ESTOQUE</th>`).join('');

    const { fechar, corpo } = ui.modal({
      titulo: 'Importar Lista',
      largura: '980px',
      corpo: `
        <div style="display:flex;justify-content:flex-end;margin-bottom:4px">
          <button type="button" id="cancelar-layout">Cancelar</button>
        </div>

        <div class="linha-acoes" style="margin-bottom:14px">
          <button type="button" class="botao-pequeno ativa" data-aba="padrao">
            Layout de Importação 01</button>
          <button type="button" class="botao-pequeno" data-aba="cadastro">
            Importar e Cadastrar Lista</button>
        </div>

        <div data-painel="padrao">
          <h2 style="font-size:24px;margin:6px 0 16px;color:#111827">Layout de Importação 01</h2>
          <table style="width:100%;border-collapse:collapse;font-size:13px">
            <thead>
              <tr>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">SKU</th>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">PREÇO DE VENDA</th>
                ${cabecalhosLojas}
              </tr>
              <tr>
                <th style="padding:6px 12px"></th>
                <th style="padding:6px 12px"></th>
                ${subLojas}
              </tr>
            </thead>
          </table>
          <div style="margin-top:14px;padding:14px 16px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;color:#4b5563;font-size:13px;line-height:1.55">
            <p style="margin:0 0 8px">A <strong>primeira linha</strong> do arquivo deve conter
              exatamente estes títulos — a ordem das colunas das lojas pode variar,
              o sistema identifica pelo nome.</p>
            <ul style="margin:0;padding-left:18px">
              <li><strong>SKU</strong> — código do produto (obrigatório)</li>
              <li><strong>PREÇO DE VENDA</strong> — valor em reais (ex.: 12,90)</li>
              <li><strong>LOJA 01 … LOJA 04</strong> — estoque de cada estabelecimento</li>
              <li>Formatos aceitos: <strong>.xlsx</strong>, <strong>.csv</strong> ou
                <strong>.tsv</strong></li>
              <li>Usa apenas produtos <strong>já cadastrados</strong>: SKUs desconhecidos
                são ignorados</li>
            </ul>
          </div>
        </div>

        <div data-painel="cadastro" hidden>
          <h2 style="font-size:24px;margin:6px 0 16px;color:#111827">Importar e Cadastrar Lista</h2>
          <table style="width:100%;border-collapse:collapse;font-size:13px">
            <thead>
              <tr>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">SKU</th>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">EAN</th>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">DESCRIÇÃO</th>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">UN.</th>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">PREÇO DE VENDA</th>
                ${cabecalhosLojas}
              </tr>
              <tr>
                <th style="padding:6px 12px"></th>
                <th style="padding:6px 12px"></th>
                <th style="padding:6px 12px"></th>
                <th style="padding:6px 12px"></th>
                <th style="padding:6px 12px"></th>
                ${subLojas}
              </tr>
            </thead>
          </table>
          <div style="margin-top:14px;padding:14px 16px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;color:#4b5563;font-size:13px;line-height:1.55">
            <p style="margin:0 0 8px">A <strong>primeira linha</strong> do arquivo deve conter
              exatamente estes títulos — a ordem das colunas das lojas pode variar,
              o sistema identifica pelo nome.</p>
            <ul style="margin:0;padding-left:18px">
              <li><strong>SKU</strong> — código do produto (obrigatório)</li>
              <li><strong>EAN</strong> — código de barras (se vazio, usa o SKU)</li>
              <li><strong>DESCRIÇÃO</strong> — nome do produto</li>
              <li><strong>UN.</strong> — unidade de venda (UN, KG, CX…)</li>
              <li><strong>PREÇO DE VENDA</strong> — valor em reais (ex.: 12,90)</li>
              <li><strong>LOJA 01 … LOJA 04</strong> — estoque de cada estabelecimento</li>
              <li>Formatos aceitos: <strong>.xlsx</strong>, <strong>.csv</strong> ou
                <strong>.tsv</strong></li>
            </ul>
            <p style="margin:10px 0 0">
              <strong>Como funciona:</strong> o sistema consulta o SKU.
              Se <strong>já existir</strong>, apenas associa ao encarte.
              Se <strong>não existir</strong>, cadastra o produto com EAN, descrição e unidade
              e depois associa.</p>
          </div>
        </div>

        <div style="margin-top:16px">
          <button type="button" class="botao-primario" id="btn-importar">
            Importar lista</button>
        </div>`,
    });

    corpo.querySelector('#cancelar-layout').addEventListener('click', fechar);

    for (const aba of corpo.querySelectorAll('[data-aba]')) {
      aba.addEventListener('click', () => {
        modoImportacao = aba.dataset.aba;
        for (const a of corpo.querySelectorAll('[data-aba]')) {
          a.classList.toggle('ativa', a === aba);
        }
        for (const p of corpo.querySelectorAll('[data-painel]')) {
          p.hidden = p.dataset.painel !== modoImportacao;
        }
      });
    }

    corpo.querySelector('#btn-importar').addEventListener('click', () => {
      fechar();
      campoArquivo.click();
    });
  });

  campoArquivo.addEventListener('change', async () => {
    const arquivo = campoArquivo.files?.[0];
    if (!arquivo) return;

    const modoCadastro = modoImportacao === 'cadastro';

    try {
      ui.toast('Lendo arquivo…');
      const linhas = await lerArquivo(arquivo);
      if (!linhas.length) { ui.toast('Arquivo sem linhas.', 'erro'); return; }

      const cabecalho = linhas[0].map((c) => String(c || '').trim().toUpperCase());
      const indiceDe = (partes) => cabecalho.findIndex(
        (h) => partes.some((p) => h === p || h.includes(p)));

      const indiceEan = indiceDe(['EAN']);
      const indiceDescricao = indiceDe(['DESCRIÇÃO', 'DESCRICAO']);
      const indiceUnidade = indiceDe(['UN.', 'UN', 'UNIDADE']);
      const indicePreco = indiceDe(['PREÇO', 'PRECO']);

      const mapaColunas = colunas.map((c) => {
        let indice = cabecalho.findIndex((h) => h === (c.nome || '').toUpperCase());
        if (indice < 0) indice = cabecalho.findIndex((h) => h === c.codigo.toUpperCase());
        return indice;
      });

      if (mapaColunas.every((i) => i < 0)) {
        ui.toast('Cabeçalho sem as colunas das lojas.', 'erro');
        return;
      }

      const registros = [];
      for (const linha of linhas.slice(1)) {
        const sku = String(linha[0] || '').trim();
        if (!sku) continue;

        const estoques = {};
        colunas.forEach((c, i) => {
          if (mapaColunas[i] >= 0) estoques[c.id] = numero(linha[mapaColunas[i]]);
        });

        registros.push({
          sku,
          estoques,
          preco: indicePreco >= 0 ? numero(linha[indicePreco]) : null,
          ean: indiceEan >= 0 ? String(linha[indiceEan] || '').trim() : '',
          descricao: indiceDescricao >= 0 ? String(linha[indiceDescricao] || '').trim() : '',
          unidade: indiceUnidade >= 0 ? String(linha[indiceUnidade] || '').trim() : '',
        });
      }

      if (!registros.length) { ui.toast('Nenhum SKU no arquivo.', 'erro'); return; }

      // ------------------------------------------------ produtos por SKU
      const skus = [...new Set(registros.map((r) => r.sku))];
      const produtos = [];
      for (let i = 0; i < skus.length; i += 200) {
        const { data, error } = await sb.from('produtos')
          .select('id, sku, ean, descricao, unidade')
          .in('sku', skus.slice(i, i + 200));
        if (error) throw new Error(error.message);
        produtos.push(...(data || []));
      }

      const porSku = new Map(produtos.map((p) => [p.sku, p]));
      let faltando = registros.filter((r) => !porSku.has(r.sku));
      let criados = 0;

      if (modoCadastro && faltando.length) {
        ui.toast(`Cadastrando ${faltando.length} produto(s)…`);

        const novosProdutos = [];
        const vistos = new Set();
        for (const r of faltando) {
          if (vistos.has(r.sku)) continue;
          vistos.add(r.sku);
          novosProdutos.push({
            sku: r.sku,
            ean: r.ean || r.sku,
            descricao: r.descricao || `PRODUTO ${r.sku}`,
            unidade: r.unidade || 'UN',
            ativo: true,
            origem: 'encarte-import',
          });
        }

        for (let i = 0; i < novosProdutos.length; i += 100) {
          const lote = novosProdutos.slice(i, i + 100);
          const { data, error } = await sb.from('produtos')
            .insert(lote).select('id, sku, ean, descricao, unidade');
          if (error && !String(error.message).includes('duplicate')) {
            throw new Error(error.message);
          }
          for (const p of data || []) porSku.set(p.sku, p);
          criados += (data || []).length;
        }

        // recarrega os que já existiam (caso o insert tenha falhado por duplicidade)
        const aindaFaltando = faltando.filter((r) => !porSku.has(r.sku));
        if (aindaFaltando.length) {
          const lista = [...new Set(aindaFaltando.map((r) => r.sku))];
          for (let i = 0; i < lista.length; i += 200) {
            const { data, error } = await sb.from('produtos')
              .select('id, sku, ean, descricao, unidade')
              .in('sku', lista.slice(i, i + 200));
            if (error) throw new Error(error.message);
            for (const p of data || []) porSku.set(p.sku, p);
          }
        }
      }

      const semProduto = registros
        .filter((r) => !porSku.has(r.sku))
        .map((r) => r.sku);

      // ------------------------------------------------ itens do encarte
      const atuais = new Map(itens.map((i) => [i.sku, i]));
      const novos = [];
      const alterados = [];

      for (const r of registros) {
        const produto = porSku.get(r.sku);
        if (!produto) continue;

        const existente = atuais.get(r.sku);
        if (existente) {
          alterados.push({
            ...existente,
            estoques: { ...existente.estoques, ...r.estoques },
            ...(r.preco !== null ? { preco_venda: r.preco } : {}),
          });
        } else {
          novos.push({
            encarte_id: encarte.id,
            produto_id: produto.id,
            sku: produto.sku,
            ean: produto.ean || r.ean || null,
            descricao: produto.descricao || r.descricao || null,
            unidade: produto.unidade || r.unidade || null,
            estoques: r.estoques,
            preco_venda: r.preco !== null ? r.preco : null,
          });
        }
      }

      for (let i = 0; i < novos.length; i += 100) {
        const { error } = await sb.from('encarte_itens').insert(novos.slice(i, i + 100));
        if (error) throw new Error(error.message);
      }

      for (const item of alterados) {
        const campos = { estoques: item.estoques };
        if (item.preco_venda !== undefined) campos.preco_venda = item.preco_venda;
        const { error } = await sb.from('encarte_itens')
          .update(campos).eq('id', item.id);
        if (error) throw new Error(error.message);
      }

      ui.toast(`${novos.length} novo(s) + ${alterados.length} atualizado(s)`
        + (criados ? ` · ${criados} produto(s) cadastrado(s)` : '')
        + (semProduto.length ? ` · ${semProduto.length} SKU(s) sem cadastro` : ''));

      await carregarItens();
      desenhar();
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      campoArquivo.value = '';
      modoImportacao = 'padrao';
    }
  });

  // ---------------------------------------------------------------- excluir
  raiz.querySelector('#excluir')?.addEventListener('click', async () => {
    if (!window.confirm(`Excluir o encarte "${encarte.nome}" e todos os itens?`)) return;
    try {
      await excluir('encartes', encarte.id);
      ui.toast('Encarte excluído.');
      ctx.irPara('#/encartes');
    } catch (erro) { ui.toast(erro.message, 'erro'); }
  });

  await carregarItens();
  desenhar();
}

// ------------------------------------------------------------------ arquivo
async function lerArquivo(arquivo) {
  const nome = arquivo.name.toLowerCase();

  if (nome.endsWith('.xlsx') || nome.endsWith('.xls')) {
    const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
    const buffer = await arquivo.arrayBuffer();
    const livro = XLSX.read(buffer, { type: 'array' });
    const planilha = livro.Sheets[livro.SheetNames[0]];
    return XLSX.utils.sheet_to_json(planilha, { header: 1, blankrows: false, raw: false });
  }

  const texto = await arquivo.text();
  return texto.split(/\r?\n/).filter((l) => l.trim()).map((linha) => {
    if (linha.includes('\t')) return linha.split('\t');
    if (linha.includes(';')) return linha.split(';');
    return linha.split(',');
  });
}
