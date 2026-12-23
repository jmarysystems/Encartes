// Detalhe do encarte: produtos com estoque por loja, filtros, importação e impressão.
import { sb, listar, criar, atualizar, excluir } from '../api.js?v=20261221b';
import * as ui from '../ui.js?v=20261221b';
import { statusDoEncarte } from './encartes.js?v=20261221b';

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

// == regra-precos inicio ==
// Antes do SQL (sem a coluna preco_promocional na consulta): o preco gravado
// em preco_venda era o promocional (Preco 2) e o Preco de Venda fica vazio.
// Depois do SQL: preco_venda = Preco de Venda (Preco 1) e
// preco_promocional = Preco Promocional (Preco 2). Nunca espelhar um no outro.
export function precosDoItem(item) {
  if (!item) return { precoVenda: null, precoPromocional: null, migrado: false };
  if ('preco_promocional' in item && item.preco_promocional !== undefined) {
    return {
      precoVenda: item.preco_venda ?? null,
      precoPromocional: item.preco_promocional ?? null,
      migrado: true,
    };
  }
  return {
    precoVenda: null,
    precoPromocional: item.preco_venda ?? null,
    migrado: false,
  };
}

export const erroColunaInexistente = (erro) => /could not find|schema cache|does not exist|pgrst204|column .* (of|in)/i
  .test(String(erro?.message || erro || ''));

// Importacao: com duas colunas de preco, Preco de Venda/Preco 1 e
// Preco Promocional/Preco 2; com uma coluna so (layout antigo), ela vale
// como Preco Promocional, mesmo se o titulo for "PRECO DE VENDA".
export function indicesPrecos(cabecalho) {
  const norm = cabecalho.map((h) => String(h || '').trim().toUpperCase());
  const achar = (partes) => norm.findIndex((h) => partes.some((p) => h.includes(p)));
  const venda = achar(['PREÇO DE VENDA', 'PRECO DE VENDA', 'PREÇO 1', 'PRECO 1']);
  const promo = achar(['PREÇO PROMOCIONAL', 'PRECO PROMOCIONAL', 'PROMOCIONAL',
    'PREÇO 2', 'PRECO 2']);
  const generico = norm.findIndex((h, i) => i !== venda && i !== promo
    && (h.includes('PREÇO') || h.includes('PRECO')));
  if (venda >= 0 && promo >= 0) return { venda, promo };
  if (promo >= 0 && generico >= 0) return { venda: generico, promo };
  if (venda >= 0 && generico >= 0) return { venda, promo: generico };
  const unico = promo >= 0 ? promo : (venda >= 0 ? venda : generico);
  return { venda: -1, promo: unico };
}
// == regra-precos fim ==

const moedaOuTraco = (v) => (v === null || v === undefined || v === '' ? '—' : moeda(v));

const AVISO_SQL_ITEM = 'Falta rodar o SQL dos campos novos do Mercafacil '
  + '(encartes-mercafacil.sql): o Preço Promocional foi salvo em preco_venda '
  + 'e os campos novos (Preço de Venda, grupo, CPF, ativa) não foram gravados.';

// Salva com os campos novos; se a coluna ainda nao existe, salva o fallback
// (promocional em preco_venda) e avisa, sem perder a edicao.
async function atualizarItemComFallback(id, dados, fallback) {
  try {
    await atualizar('encarte_itens', id, dados);
    return false;
  } catch (erro) {
    if (!erroColunaInexistente(erro)) throw erro;
    await atualizar('encarte_itens', id, fallback);
    ui.toast(AVISO_SQL_ITEM, 'erro');
    return true;
  }
}

async function criarItemComFallback(dados, fallback) {
  try {
    await criar('encarte_itens', dados);
    return false;
  } catch (erro) {
    if (!erroColunaInexistente(erro)) throw erro;
    await criar('encarte_itens', fallback);
    ui.toast(AVISO_SQL_ITEM, 'erro');
    return true;
  }
}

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
  const ativos = new Map();
  const imagens = new Map();   // produto_id -> url da foto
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
            encarte.data_final ? ui.dataBR(encarte.data_final) : '—'}${
            encarte.descricao ? ` · ${ui.esc(encarte.descricao)}` : ''}${
            encarte.canal ? ` · Canal: ${ui.esc(encarte.canal)}` : ''}${
            encarte.tipo_oferta ? ` · ${ui.esc(encarte.tipo_oferta)}` : ''}${
            encarte.lojas_participantes
              ? ` · Lojas: ${ui.esc(encarte.lojas_participantes)}` : ''}${
            encarte.segmento_publico
              ? ` · Segmento: ${ui.esc(encarte.segmento_publico)}` : ''}${
            encarte.origem ? ` · Origem: ${ui.esc(encarte.origem)}${
              encarte.origem_id ? ` (${ui.esc(encarte.origem_id)})` : ''}` : ''}</p>
          <p class="sub" id="aviso-sql" hidden></p>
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
          <button type="button" class="botao-pequeno" id="conferencia">Conferência</button>
          <button type="button" class="botao-pequeno" id="exportar">Exportar Excel</button>
          <button type="button" class="botao-pequeno" id="rupturas">
            Análise de Ruptura e Transferência(Ativos)</button>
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
    imagens.clear();
    const ids = [...new Set(itens.map((i) => i.produto_id).filter(Boolean))];
    for (let i = 0; i < ids.length; i += 200) {
      const lote = ids.slice(i, i + 200);
      const [{ data }, { data: fotos }] = await Promise.all([
        sb.from('produtos').select('id, ativo').in('id', lote),
        sb.from('produto_imagens').select('produto_id, url, ordem')
          .in('produto_id', lote).order('ordem'),
      ]);
      for (const p of data || []) ativos.set(p.id, p.ativo !== false);
      for (const f of fotos || []) {
        if (f.url && !imagens.has(f.produto_id)) imagens.set(f.produto_id, f.url);
      }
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

    // Colunas novas só depois do SQL (quando vêm na consulta).
    const temGrupo = itens.some((i) => 'grupo' in i);
    const temMinCpf = itens.some((i) => 'min_cpf' in i);
    const temMaxCpf = itens.some((i) => 'max_cpf' in i);
    const temAtiva = itens.some((i) => 'ativa' in i);
    const extras = [temGrupo, temMinCpf, temMaxCpf, temAtiva].filter(Boolean).length;

    const avisoSql = raiz.querySelector('#aviso-sql');
    if (avisoSql) {
      const semSql = !('status' in encarte)
        || (itens.length > 0 && !itens.some((i) => 'preco_promocional' in i));
      avisoSql.hidden = !semSql;
      avisoSql.textContent = semSql
        ? 'Campos novos do Mercafacil aguardando o SQL (encartes-mercafacil.sql): '
          + 'o preço exibido em Preço Promocional é o gravado e o Preço de Venda fica vazio.'
        : '';
    }

    alvo.innerHTML = `
      <div class="tabela-rolagem"><table>
        <thead>
          <tr>
            <th rowspan="2">Foto</th>
            <th rowspan="2">SKU</th>
            <th rowspan="2">EAN</th>
            <th rowspan="2">Descrição</th>
            <th rowspan="2">Un.</th>
            <th rowspan="2" class="num">Preço de Venda</th>
            <th rowspan="2" class="num">Preço Promocional</th>
            ${temGrupo ? '<th rowspan="2">Grupo</th>' : ''}
            ${temMinCpf ? '<th rowspan="2" class="num">Mín. CPF</th>' : ''}
            ${temMaxCpf ? '<th rowspan="2" class="num">Máx. CPF</th>' : ''}
            ${temAtiva ? '<th rowspan="2">Ativa</th>' : ''}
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
            const precos = precosDoItem(i);
            const celulaPreco = (valor) => (podeEditar
              ? `<button type="button" class="botao-pequeno"
                   data-preco="${ui.esc(i.id)}">${moedaOuTraco(valor)}</button>`
              : moedaOuTraco(valor));
            const foto = imagens.get(i.produto_id);
            return `<tr>
              <td class="foto">${foto
                ? `<img src="${ui.esc(foto)}" alt="${ui.esc(i.descricao || '')}"
                     loading="lazy" referrerpolicy="no-referrer"
                     onerror="this.replaceWith(document.createTextNode('—'))">`
                : '—'}</td>
              <td class="mono">${ui.esc(i.sku)}</td>
              <td class="mono">${ui.esc(i.ean || '—')}</td>
              <td>${ui.esc(i.descricao || '')}</td>
              <td>${ui.esc(i.unidade || '')}</td>
              <td class="num">${celulaPreco(precos.precoVenda)}</td>
              <td class="num">${celulaPreco(precos.precoPromocional)}</td>
              ${temGrupo ? `<td>${ui.esc(i.grupo || '—')}</td>` : ''}
              ${temMinCpf ? `<td class="num">${i.min_cpf ?? '—'}</td>` : ''}
              ${temMaxCpf ? `<td class="num">${i.max_cpf ?? '—'}</td>` : ''}
              ${temAtiva ? `<td>${i.ativa === false ? 'Não' : 'Sim'}</td>` : ''}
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
          <th colspan="${7 + extras}" class="num">Total (${lista.length} itens)</th>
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

        const precos = precosDoItem(item);
        const valorInput = (v) => (v === null || v === undefined ? '' : Number(v));
        const { fechar, corpo } = ui.modal({
          titulo: `Preços — ${item.sku}`,
          largura: '560px',
          corpo: `
            <p class="sub">${ui.esc(item.descricao || '')}</p>
            <div class="grade grade-2">
              <label class="campo"><span>Preço de Venda (R$)</span>
                <input id="preco-venda" type="number" step="0.01" min="0"
                       value="${valorInput(precos.precoVenda)}"></label>
              <label class="campo"><span>Preço Promocional (R$)</span>
                <input id="preco-promocional" type="number" step="0.01" min="0" autofocus
                       value="${valorInput(precos.precoPromocional)}"></label>
              <label class="campo"><span>Grupo</span>
                <input id="grupo" value="${ui.esc(item.grupo || '')}"></label>
              <label class="campo"><span>Tipo de Oferta</span>
                <input id="tipo-oferta" value="${ui.esc(item.tipo_oferta || '')}"></label>
              <label class="campo"><span>Mín. CPF</span>
                <input id="min-cpf" type="number" step="1" min="0"
                       value="${valorInput(item.min_cpf)}"></label>
              <label class="campo"><span>Máx. CPF</span>
                <input id="max-cpf" type="number" step="1" min="0"
                       value="${valorInput(item.max_cpf)}"></label>
              <label class="campo"><span>Ativa</span>
                <input id="ativa" type="checkbox" ${item.ativa === false ? '' : 'checked'}></label>
            </div>
            <div class="linha-acoes" style="margin-top:12px">
              <button type="button" class="botao-primario" id="salvar">Salvar</button>
              <button type="button" id="cancelar">Cancelar</button>
            </div>`,
        });

        corpo.querySelector('#cancelar').addEventListener('click', fechar);
        corpo.querySelector('#salvar').addEventListener('click', async () => {
          const numeroOuNulo = (id) => {
            const v = corpo.querySelector(id).value;
            return v === '' ? null : Number(v);
          };
          const precoVenda = numeroOuNulo('#preco-venda');
          const precoPromocional = numeroOuNulo('#preco-promocional');
          const dados = {
            preco_venda: precoVenda,
            preco_promocional: precoPromocional,
            grupo: corpo.querySelector('#grupo').value.trim() || null,
            tipo_oferta: corpo.querySelector('#tipo-oferta').value.trim() || null,
            min_cpf: numeroOuNulo('#min-cpf'),
            max_cpf: numeroOuNulo('#max-cpf'),
            ativa: corpo.querySelector('#ativa').checked,
          };
          try {
            const semSql = await atualizarItemComFallback(item.id, dados,
              { preco_venda: precoPromocional ?? 0 });
            if (semSql) {
              item.preco_venda = precoPromocional ?? 0;
              delete item.preco_promocional;
            } else {
              Object.assign(item, dados);
            }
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
  // Formata quantidade respeitando a unidade (UN inteiro, KG com 3 casas)
  function formatarQtd(valor, unidade = '') {
    const n = Number(valor) || 0;
    const isFracionado = String(unidade).trim().toUpperCase() === 'KG';
    return n.toLocaleString('pt-BR', {
      minimumFractionDigits: isFracionado ? 3 : 0,
      maximumFractionDigits: isFracionado ? 3 : 0,
    });
  }

  // Formata totais gerais (arredonda se for inteiro, senão 2 casas)
  function formatarTotal(valor) {
    const n = Number(valor) || 0;
    const temDecimal = !Number.isInteger(n);
    return n.toLocaleString('pt-BR', {
      minimumFractionDigits: temDecimal ? 3 : 0,
      maximumFractionDigits: temDecimal ? 3 : 0,
    });
  }

  function statusDe(estoques) {
    let total = 0;
    let maior = -Infinity;
    let indiceMaior = 0;
    const negativos = [];
    const zeros = [];
    const baixos = [];

    estoques.forEach((v, i) => {
      total += v;
      if (v < 0) negativos.push(i);
      else if (v === 0) zeros.push(i);
      else if (v <= 15) baixos.push(i);
      if (v > maior) { maior = v; indiceMaior = i; }
    });

    const rot = (i) => `L${String(i + 1).padStart(2, '0')}`;

    if (negativos.length) {
      const partes = [`Negativo ${negativos.map(rot).join(' / ')}`];
      if (zeros.length) partes.push(`Ruptura ${zeros.map(rot).join(' / ')}`);
      return { texto: partes.join(' · '), cor: 'roxo' };
    }
    if (zeros.length) {
      const partes = [`Ruptura ${zeros.map(rot).join(' / ')}`];
      if (baixos.length) partes.push(`Baixo ${baixos.map(rot).join(' / ')}`);
      return { texto: partes.join(' · '), cor: 'vermelho' };
    }
    if (baixos.length) {
      return { texto: `Repor ${baixos.map(rot).join(' / ')}`, cor: 'laranja' };
    }
    if (total > 0 && maior / total >= 0.6) {
      return { texto: `Concentrado na ${rot(indiceMaior)}`, cor: 'amarelo' };
    }
    if (maior >= 8000) return { texto: 'Alto Volume', cor: 'verde' };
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
      const maxLoja = Math.max(...totaisLoja, 0);
      const indiceMaior = totaisLoja.indexOf(maxLoja);
      const participacao = volume > 0 ? (maxLoja / volume) * 100 : 0;

      const rupturas = new Set();
      const negativos = new Set();
      const baixos = new Set();

      for (const i of lista) {
        if (!i.estoques) continue;
        colunas.forEach((c) => {
          const v = Number(i.estoques[c.id]) || 0;
          const chave = `${i.sku} (${c.codigo})`;
          if (v < 0) negativos.add(chave);
          else if (v === 0) rupturas.add(chave);
          else if (v <= 15) baixos.add(chave);
        });
      }

      const listaNegativos = [...negativos];
      const listaRupturas = [...rupturas];

      const linhas = lista.map((i) => {
        const estoques = colunas.map((c) => Number(i.estoques?.[c.id]) || 0);
        const total = estoques.reduce((s, v) => s + v, 0);
        const status = statusDe(estoques);
        const precos = precosDoItem(i);
        const foto = imagens.get(i.produto_id);

        const temDesconto = precos.precoVenda > 0
          && precos.precoPromocional > 0
          && precos.precoPromocional < precos.precoVenda;
        const pctDesconto = temDesconto
          ? Math.round(((precos.precoVenda - precos.precoPromocional) / precos.precoVenda) * 100)
          : 0;

        return `<tr>
          <td class="foto">${foto
            ? `<img src="${escTexto(foto)}" alt="" referrerpolicy="no-referrer">`
            : '<span class="sem-foto">—</span>'}</td>
          <td class="mono">${escTexto(i.sku)}</td>
          <td class="mono muted">${escTexto(i.ean || '—')}</td>
          <td class="desc">${escTexto(i.descricao || '')}</td>
          <td class="center"><span class="un">${escTexto(i.unidade || '')}</span></td>
          <td class="num muted">${moedaOuTraco(precos.precoVenda)}</td>
          <td class="num promo">
            ${moedaOuTraco(precos.precoPromocional)}
            ${temDesconto ? `<span class="badge-desc">-${pctDesconto}%</span>` : ''}
          </td>
          ${estoques.map((v) => {
            const cls = v < 0 ? 'negativo' : v === 0 ? 'zero' : v <= 15 ? 'baixo' : '';
            return `<td class="num ${cls}">${formatarQtd(v, i.unidade)}</td>`;
          }).join('')}
          <td class="num forte">${formatarQtd(total, i.unidade)}</td>
          <td class="status-col"><span class="tag ${status.cor}">${escTexto(status.texto)}</span></td>
        </tr>`;
      }).join('');

      const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Relatório do Encarte — ${escTexto(encarte.nome)}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px 24px;
    font-family: "Segoe UI", system-ui, -apple-system, Arial, sans-serif;
    color: #111827;
    font-size: 10.5px;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .topo {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 2px solid #0f2744;
    padding-bottom: 10px;
    margin-bottom: 14px;
  }
  h1 { font-size: 19px; margin: 0 0 3px; color: #0f2744; letter-spacing: -0.2px; }
  .sub { color: #4b5563; font-size: 9.5px; }
  .topo .direita { text-align: right; font-size: 9.5px; color: #374151; line-height: 1.5; }

  .cards {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 10px;
    margin-bottom: 16px;
  }
  .card {
    border: 1px solid #e5e7eb;
    border-top: 3px solid #9ca3af;
    border-radius: 6px;
    padding: 8px 10px;
    background: #fff;
  }
  .card.azul { border-top-color: #1d4ed8; }
  .card.verde { border-top-color: #15803d; }
  .card.roxo { border-top-color: #7e22ce; }
  .card.vermelho { border-top-color: #b3261e; }
  .card.laranja { border-top-color: #c2410c; }
  .card .rot { font-size: 8px; letter-spacing: .5px; color: #6b7280; text-transform: uppercase; font-weight: 600; }
  .card .val { font-size: 16px; font-weight: 700; margin: 3px 0 2px; color: #0f2744; }
  .card .obs { font-size: 8px; color: #6b7280; line-height: 1.3; }

  .secao-titulo {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin: 0 0 6px;
  }
  h2 { font-size: 10.5px; margin: 0; color: #0f2744; text-transform: uppercase; letter-spacing: .5px; }
  .legenda { font-size: 8.5px; color: #4b5563; display: flex; gap: 10px; }
  .legenda span { display: inline-flex; align-items: center; gap: 4px; }
  .dot { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
  .dot.roxo { background: #f3e8ff; border: 1px solid #7e22ce; }
  .dot.vermelho { background: #fdecea; border: 1px solid #b3261e; }
  .dot.laranja { background: #fef3c7; border: 1px solid #b45309; }

  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tfoot { display: table-row-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }

  th, td { border: 1px solid #d1d5db; padding: 4px 6px; text-align: left; vertical-align: middle; }
  th {
    background: #0f2744;
    color: #fff;
    font-size: 8px;
    text-transform: uppercase;
    letter-spacing: .4px;
    font-weight: 600;
  }
  th .sub { color: #c7d2fe; font-size: 7px; font-weight: 400; display: block; margin-top: 1px; }

  tbody tr:nth-child(even) td { background: #f9fafb; }
  tbody tr:nth-child(even) td.negativo { background: #f3e8ff; }
  tbody tr:nth-child(even) td.zero { background: #fdecea; }
  tbody tr:nth-child(even) td.baixo { background: #fef3c7; }
  tbody tr:nth-child(even) td.forte { background: #eef2f6; }

  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  td.center, th.center { text-align: center; }
  td.mono { font-family: ui-monospace, Consolas, monospace; font-size: 9.5px; white-space: nowrap; }
  td.muted { color: #6b7280; }
  td.desc { font-weight: 500; color: #111827; }
  td.promo { font-weight: 700; color: #0f2744; }
  .badge-desc {
    display: inline-block;
    margin-left: 4px;
    padding: 1px 4px;
    font-size: 7.5px;
    font-weight: 700;
    color: #15803d;
    background: #dcfce7;
    border-radius: 3px;
  }
  .un {
    display: inline-block;
    padding: 1px 4px;
    font-size: 8px;
    font-weight: 600;
    background: #e5e7eb;
    color: #374151;
    border-radius: 3px;
  }

  td.foto { text-align: center; width: 42px; padding: 2px; }
  td.foto img { width: 32px; height: 32px; object-fit: contain; display: block; margin: 0 auto; }
  .sem-foto { color: #9ca3af; }

  td.negativo { color: #6b21a8; font-weight: 700; background: #f3e8ff; }
  td.zero { color: #b3261e; font-weight: 700; background: #fdecea; }
  td.baixo { color: #b45309; font-weight: 700; background: #fef3c7; }
  td.forte { font-weight: 700; background: #f3f4f6; }

  td.status-col { white-space: nowrap; }
  .tag { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 7.5px; font-weight: 600; }
  .tag.roxo { background: #f3e8ff; color: #6b21a8; }
  .tag.vermelho { background: #fdecea; color: #b3261e; }
  .tag.laranja { background: #ffedd5; color: #b45309; }
  .tag.amarelo { background: #fef9c3; color: #854d0e; }
  .tag.verde { background: #dcfce7; color: #15803d; }

  tr.subtotal td {
    background: #e5e7eb !important;
    font-weight: 700;
    text-transform: uppercase;
    font-size: 8.5px;
    border-top: 2px solid #0f2744;
  }

  .rodape {
    margin-top: 10px;
    padding-top: 6px;
    border-top: 1px solid #e5e7eb;
    display: flex;
    justify-content: space-between;
    font-size: 8px;
    color: #6b7280;
  }

  @page { size: A4 landscape; margin: 9mm; }
</style></head>
<body>
  <div class="topo">
    <div>
      <h1>Relatório do Encarte — ${escTexto(encarte.nome)}</h1>
      <div class="sub">${escTexto(encarte.codigo)} · ${escTexto(ui.dataBR(encarte.data_inicial))} a ${
        escTexto(ui.dataBR(encarte.data_final))} · ${escTexto(st.texto)}${
        encarte.descricao ? ` · ${escTexto(encarte.descricao)}` : ''}${
        encarte.canal ? ` · Canal: ${escTexto(encarte.canal)}` : ''}${
        encarte.tipo_oferta ? ` · ${escTexto(encarte.tipo_oferta)}` : ''}${
        termo ? ` · Filtro: “${escTexto(termo)}”` : ''}</div>
    </div>
    <div class="direita">
      Emissão: <strong>${new Date().toLocaleDateString('pt-BR')}</strong><br>
      Base: <strong>${lista.length}</strong> produto(s)
    </div>
  </div>

  <div class="cards">
    <div class="card azul">
      <div class="rot">Volume total</div>
      <div class="val">${formatarTotal(volume)}</div>
      <div class="obs">Distribuído entre ${colunas.length} lojas</div>
    </div>
    <div class="card verde">
      <div class="rot">Maior concentração</div>
      <div class="val">${escTexto(colunas[indiceMaior]?.codigo || '—')} (${
        participacao.toFixed(1).replace('.', ',')}%)</div>
      <div class="obs">${formatarTotal(maxLoja)} un./kg</div>
    </div>
    <div class="card roxo">
      <div class="rot">Saldo negativo</div>
      <div class="val">${listaNegativos.length} ocorrência(s)</div>
      <div class="obs">${escTexto(listaNegativos.slice(0, 3).join(' • ') || 'Nenhuma')}</div>
    </div>
    <div class="card vermelho">
      <div class="rot">Ruptura (zero)</div>
      <div class="val">${listaRupturas.length} ocorrência(s)</div>
      <div class="obs">${escTexto(listaRupturas.slice(0, 3).join(' • ') || 'Nenhuma')}</div>
    </div>
    <div class="card laranja">
      <div class="rot">Estoque baixo (≤ 15)</div>
      <div class="val">${baixos.size} ocorrência(s)</div>
      <div class="obs">Risco de falta</div>
    </div>
  </div>

  <div class="secao-titulo">
    <h2>Produtos do encarte e estoque por loja</h2>
    <div class="legenda">
      <span><i class="dot roxo"></i>Negativo (&lt; 0)</span>
      <span><i class="dot vermelho"></i>Ruptura (0)</span>
      <span><i class="dot laranja"></i>Baixo (1 a 15)</span>
    </div>
  </div>

  <table>
    <thead><tr>
      <th class="center">Foto</th>
      <th>SKU</th>
      <th>EAN</th>
      <th>Descrição</th>
      <th class="center">Un.</th>
      <th class="num">Preço Venda</th>
      <th class="num">Preço Promo</th>
      ${colunas.map((c) => `<th class="num">${escTexto(c.codigo)}<span class="sub">${
        escTexto(c.cidade)}</span></th>`).join('')}
      <th class="num">Total</th>
      <th>Status</th>
    </tr></thead>
    <tbody>${linhas}</tbody>
    <tfoot><tr class="subtotal">
      <td colspan="7">Subtotal por estabelecimento (${lista.length} SKUs)</td>
      ${totaisLoja.map((v) => `<td class="num">${formatarTotal(v)}</td>`).join('')}
      <td class="num">${formatarTotal(volume)}</td>
      <td></td>
    </tr></tfoot>
  </table>

  <div class="rodape">
    <span>Sistema Encartes · Relatório de Estoque e Preços</span>
    <span>Gerado em ${new Date().toLocaleString('pt-BR')}</span>
  </div>

  <script>
    window.addEventListener('load', function () {
      setTimeout(function () { window.print(); }, 250);
    });
  <\/script>
</body></html>`;

      const janela = window.open('', '_blank');
      if (!janela) { ui.toast('Libere pop-ups para imprimir.', 'erro'); return; }
      janela.document.open();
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

      const temExtras = lista.some((i) => 'grupo' in i || 'min_cpf' in i
        || 'max_cpf' in i || 'ativa' in i);
      const dados = [['SKU', 'EAN', 'Descrição', 'Un.', 'Preço de Venda',
        'Preço Promocional',
        ...(temExtras ? ['Grupo', 'Mín. CPF', 'Máx. CPF', 'Ativa'] : []),
        ...colunas.map((c) => `${c.codigo} - ${c.cidade}`), 'Total']];

      for (const i of lista) {
        const estoques = colunas.map((c) => Number(i.estoques?.[c.id]) || 0);
        const precos = precosDoItem(i);
        dados.push([i.sku, i.ean || '', i.descricao || '', i.unidade || '',
          precos.precoVenda ?? '', precos.precoPromocional ?? '',
          ...(temExtras ? [i.grupo || '', i.min_cpf ?? '', i.max_cpf ?? '',
            i.ativa === false ? 'Não' : 'Sim'] : []),
          ...estoques, estoques.reduce((s, v) => s + v, 0)]);
      }

      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
      const planilha = XLSX.utils.aoa_to_sheet(dados);
      planilha['!cols'] = [
        { wch: 12 }, { wch: 16 }, { wch: 48 }, { wch: 6 }, { wch: 14 }, { wch: 16 },
        ...(temExtras ? [{ wch: 24 }, { wch: 10 }, { wch: 10 }, { wch: 8 }] : []),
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
  raiz.querySelector('#rupturas')?.addEventListener('click', gerarRupturas);
  raiz.querySelector('#conferencia')?.addEventListener('click', gerarConferencia);



// -------------------------------------- publicação no repositório temporário
const REPO_TEMP = 'jmarysystems/temporario';
const URL_TEMP = 'https://www.jmarysystems.com.br/temporario';


function base64UTF8(texto) {
  const bytes = new TextEncoder().encode(texto);
  let binario = '';
  const bloco = 8192;
  for (let i = 0; i < bytes.length; i += bloco) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + bloco));
  }
  return btoa(binario);
}

function carimboData() {
  const agora = new Date();
  const dois = (n) => String(n).padStart(2, '0');
  return `${agora.getFullYear()}${dois(agora.getMonth() + 1)}${dois(agora.getDate())}`
    + `-${dois(agora.getHours())}${dois(agora.getMinutes())}${dois(agora.getSeconds())}`;
}

async function esperarPublicacao(url) {
  const limite = Date.now() + 180000;   // até 3 minutos

  while (Date.now() < limite) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const resposta = await fetch(`${url}?v=${Date.now()}`, { cache: 'no-store' });
      if (resposta.ok) return true;
    } catch (erro) {
      // ainda compilando
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((ok) => { setTimeout(ok, 5000); });
  }

  return false;
}

async function obterTokenPublicacao() {
  try {
    const { data, error } = await sb.from('config_publicacao')
      .select('github_token').eq('id', 1).maybeSingle();
    if (!error && data && data.github_token) return data.github_token;
  } catch (erro) {
    // segue para o prompt
  }

  const digitado = window.prompt(
    'Cole o token do GitHub para publicar em ' + URL_TEMP + ':');
  if (!digitado) throw new Error('Publicação cancelada.');
  return digitado.trim();
}

async function publicarTemporario(html, nomeArquivo) {
  const token = await obterTokenPublicacao();

  const nome = nomeArquivo || `relatorio-${carimboData()}.html`;
  const resposta = await fetch(
    `https://api.github.com/repos/${REPO_TEMP}/contents/${nome}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: `Relatório de rupturas ${nome}`,
        content: base64UTF8(html),
      }),
    });

  if (!resposta.ok) {
    const erro = await resposta.json().catch(() => ({}));
    throw new Error(erro.message || `GitHub ${resposta.status}`);
  }

  return `${URL_TEMP}/${nome}`;
}


// ---------------------------------------- conferência (abaixo do custo)
async function gerarConferencia() {
  const botao = raiz.querySelector('#conferencia');
  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Gerando conferência…';
  try {
    if (!itens.length) { ui.toast('O encarte está vazio.', 'erro'); return; }
    const ids = Array.from(new Set(itens.map((i) => i.produto_id).filter(Boolean)));
    const custos = new Map(); // produto_id|loja_id -> {custo, fonte}
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await sb.from('produto_por_estabelecimento')
        .select('produto_id, loja_id, custo_ultima_entrada, custo_reposicao')
        .in('produto_id', ids.slice(i, i + 100));
      if (error) throw new Error(error.message);
      for (const l of data || []) {
        const ult = Number(l.custo_ultima_entrada) || 0;
        const rep = Number(l.custo_reposicao) || 0;
        custos.set(`${l.produto_id}|${l.loja_id}`, ult > 0
          ? { custo: ult, fonte: 'última entrada' }
          : { custo: rep, fonte: 'reposição (fallback)' });
      }
    }
    const linhas = [];
    let semCusto = 0;
    for (const item of itens) {
      const precosItem = precosDoItem(item);
      const preco = Number(precosItem.precoPromocional) || 0;
      if (!(preco > 0)) continue;
      for (const loja of colunas) {
        const c = custos.get(`${item.produto_id}|${loja.id}`);
        if (!c || !(c.custo > 0)) { semCusto += 1; continue; }
        if (preco >= c.custo) continue;
        const estoque = Number(item.estoques?.[loja.id]) || 0;
        linhas.push({ loja: `${loja.codigo} - ${loja.cidade}`, sku: item.sku,
          descricao: item.descricao || '', ean: item.ean || '', unidade: item.unidade || 'UN',
          preco, precoVenda: precosItem.precoVenda, custo: c.custo, fonte: c.fonte, estoque,
          exposicao: Math.max(estoque, 0) * (c.custo - preco) });
      }
    }
    linhas.sort((a, b) => b.exposicao - a.exposicao);
    const skus = new Set(linhas.map((l) => l.sku)).size;
    const exposicaoTotal = linhas.reduce((s2, l) => s2 + l.exposicao, 0);
    const estoquePos = linhas.reduce((s2, l) => s2 + Math.max(l.estoque, 0), 0);
    const hoje = new Date().toLocaleDateString('pt-BR');
    const qtd = (v) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
    const corpo = linhas.map((l, i) => `<tr><td class="n">${i + 1}</td><td>${ui.esc(l.loja)}</td>`
      + `<td><b>${ui.esc(l.sku)} - ${ui.esc(l.descricao)}</b><div class="sub">EAN ${ui.esc(l.ean)} · ${ui.esc(l.unidade)} · custo ${ui.esc(l.fonte)}</div></td>`
      + `<td class="n">${moedaOuTraco(l.precoVenda)}</td><td class="n">${moeda(l.preco)}</td><td class="n">${moeda(l.custo)}</td>`
      + `<td class="n neg"><b>-${moeda(l.custo - l.preco)}</b><div class="sub">-${((l.custo - l.preco) / l.custo * 100).toFixed(2).replace('.', ',')}%</div></td>`
      + `<td class="n">${qtd(l.estoque)}</td><td class="n"><b>${moeda(l.exposicao)}</b></td></tr>`).join('\n');
    const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">`
      + `<meta name="viewport" content="width=device-width,initial-scale=1">`
      + `<title>${ui.esc(encarte.nome)} ${ui.esc(encarte.codigo)} - conferência ${hoje}</title><style>`
      + `*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;background:#eef3f8;color:#17202a;margin:0;padding:24px}`
      + `.wrap{max-width:1280px;margin:auto}h1{color:#0b2a4a;margin:0 0 6px;font-size:28px}h2{color:#0b2a4a;margin:30px 0 10px;font-size:21px}.sub{color:#667;font-size:12px}`
      + `.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin:18px 0}`
      + `.card{background:#fff;border-top:4px solid #1565c0;border-radius:10px;padding:16px;box-shadow:0 1px 4px #0002}.card b{font-size:25px;color:#0b2a4a;display:block;margin-bottom:4px}`
      + `.nota{background:#fff8e1;border-left:4px solid #f2b705;padding:13px 16px;border-radius:6px;margin:16px 0;font-size:14px;line-height:1.45}`
      + `.tablewrap{overflow-x:auto;background:#fff;border-radius:10px;box-shadow:0 1px 4px #0002}`
      + `table{width:100%;border-collapse:collapse;min-width:1050px}th{background:#0b2a4a;color:#fff;text-align:left;padding:11px 10px;font-size:13px;white-space:nowrap}`
      + `td{padding:10px;border-top:1px solid #e5e8eb;font-size:14px;vertical-align:top}tbody tr:nth-child(even){background:#f7fafc}`
      + `.n{text-align:right;white-space:nowrap}th.n{text-align:right}.neg{color:#b3261e}`
      + `tfoot td{background:#dcebf7;font-weight:bold;border-top:2px solid #1565c0}`
      + `@media(max-width:700px){body{padding:12px}h1{font-size:22px}}</style></head><body><div class="wrap">`
      + `<h1>${ui.esc(encarte.nome)} (${ui.esc(encarte.codigo)}) — conferência</h1>`
      + `<div class="sub">Claeck Supermercados · ${itens.length} itens · conferência em ${hoje} · custo da última entrada por loja</div>`
      + `<div class="cards"><div class="card"><b>${skus} SKUs</b>abaixo do custo, de ${itens.length} itens</div>`
      + `<div class="card"><b>${linhas.length} loja-itens</b>com promo abaixo do custo</div>`
      + `<div class="card"><b>${moeda(exposicaoTotal)}</b>exposição no estoque positivo</div></div>`
      + `<div class="nota"><b>Leitura:</b> são <b>${skus} SKUs</b> e <b>${linhas.length} loja-itens</b> com preço promocional menor que o custo da última entrada da própria loja (fallback custo de reposição); exposição de <b>${moeda(exposicaoTotal)}</b> no estoque positivo de ${qtd(estoquePos)} un. Pode haver promoção combinada/bonificação — a lista é para validação.${semCusto ? ` ${semCusto} loja-itens sem custo para comparar ficaram fora.` : ''}</div>`
      + `<h2>Preço promocional abaixo do custo</h2>`
      + (linhas.length
        ? `<div class="tablewrap"><table><thead><tr><th class="n">#</th><th>Loja</th><th>SKU - Descrição</th><th class="n">Preço de Venda</th><th class="n">Preço Promocional</th><th class="n">Custo</th><th class="n">Diferença</th><th class="n">Estoque</th><th class="n">Exposição</th></tr></thead><tbody>${corpo}</tbody>`
          + `<tfoot><tr><td colspan="8">Total (${linhas.length} loja-itens)</td><td class="n">${moeda(exposicaoTotal)}</td></tr></tfoot></table></div>`
        : '<p>Nenhum item abaixo do custo.</p>')
      + `</div></body></html>`;
    botao.textContent = 'Publicando…';
    const slug = String(encarte.codigo || 'encarte').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const link = await publicarTemporario(html, `conferencia-${slug}-${carimboData()}.html`);
    botao.textContent = 'Aguardando o GitHub…';
    await esperarPublicacao(link);
    ui.toast('Conferência publicada: ' + link);
    window.open(link, '_blank');
  } catch (erro) {
    ui.toast(erro.message, 'erro');
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

// ---------------------------------------- análise de ruptura (itens do encarte)
async function paginar(montar) {
  const LOTE = 1000;
  const saida = [];
  let inicio = 0;

  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await montar().range(inicio, inicio + LOTE - 1);
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    saida.push(...data);
    if (data.length < LOTE) break;
    inicio += LOTE;
    if (inicio > 60000) break;
  }

  return saida;
}

const refDe = (m) => {
  const d3 = ((m.mes_09 || 0) + (m.mes_10 || 0) + (m.mes_11 || 0)) / 91;
  const d6 = ((m.mes_06 || 0) + (m.mes_07 || 0) + (m.mes_08 || 0)
    + (m.mes_09 || 0) + (m.mes_10 || 0) + (m.mes_11 || 0)) / 183;
  return Math.max(d3, d6);
};

async function gerarRupturas() {
  const botao = raiz.querySelector('#rupturas');
  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Gerando relatório…';

  try {
    const anoRef = new Date().getFullYear();
    const skus = Array.from(new Set(itens.map((i) => i.sku).filter(Boolean)));
    if (!skus.length) { ui.toast('O encarte está vazio.', 'erro'); return; }

    const STATUS = { Ruptura: 0, 'Crítico': 1, 'Atenção': 2 };

    // itens em risco entre os SKUs do encarte
    const risco = [];
    for (let i = 0; i < skus.length; i += 100) {
      const lote = skus.slice(i, i + 100);
      // eslint-disable-next-line no-await-in-loop
      const { data, error } = await sb.from('vw_ruptura_loja')
        .select('loja_id, sku, descricao, unidade, marca, estoque, m9, m10, m11, d3, d6, ref, dias, situacao, need')
        .eq('ano', anoRef)
        .eq('ativo', true)
        .not('situacao', 'is', null)
        .in('sku', lote);

      if (error) throw new Error(error.message);
      risco.push(...(data || []));
    }

    if (!risco.length) {
      ui.toast('Nenhum item do encarte em rupture/crítico/atenção.', 'erro');
      return;
    }

    const { data: giro } = await sb.from('vw_giro_loja')
      .select('loja_id, itens').eq('ano', anoRef);

    // estoque e médias de todas as lojas para esses SKUs
    const porSku = new Map();
    for (let i = 0; i < skus.length; i += 100) {
      const lote = skus.slice(i, i + 100);
      // eslint-disable-next-line no-await-in-loop
      const { data, error } = await sb.from('produto_estoque_vendas_mensais')
        .select('sku, loja_id, estoque, mes_06, mes_07, mes_08, mes_09, mes_10, mes_11')
        .eq('ano', anoRef)
        .in('sku', lote);

      if (error) throw new Error(error.message);

      for (const l of data || []) {
        if (!porSku.has(l.sku)) porSku.set(l.sku, {});
        porSku.get(l.sku)[l.loja_id] = {
          est: Number(l.estoque) || 0,
          ref: refDe(l),
          m10: Number(l.mes_10) || 0,
          m11: Number(l.mes_11) || 0,
        };
      }
    }

    const lojas = colunas.map((c) => ({ id: c.id, nome: c.codigo }));
    const numeroLoja = (id) => Number((colunas.find((c) => c.id === id)?.codigo || '')
      .match(/(\d+)/)?.[1] || 0);

    const ordenadas = [...risco].sort((a, b) => (
      (STATUS[a.situacao] ?? 3) - (STATUS[b.situacao] ?? 3)
      || Number(b.ref) - Number(a.ref)
    ));

    const recebido = new Map();
    const origemDe = new Map();
    const estoqueAtual = new Map();
    const mv = [];

    for (const r of risco) {
      if (!estoqueAtual.has(r.sku)) {
        const mapa = {};
        for (const [lojaId, dados] of Object.entries(porSku.get(r.sku) || {})) {
          mapa[lojaId] = dados.est;
        }
        estoqueAtual.set(r.sku, mapa);
      }
    }

    for (const r of ordenadas) {
      const chave = `${r.loja_id}|${r.sku}`;
      const precisa = Number(r.need) || 0;
      if (precisa <= 0) continue;

      const estoques = estoqueAtual.get(r.sku) || {};
      let melhor = null;
      let melhorSobra = 0;

      for (const loja of lojas) {
        if (loja.id === r.loja_id) continue;
        const info = (porSku.get(r.sku) || {})[loja.id];
        if (!info) continue;

        const atual = estoques[loja.id] !== undefined ? estoques[loja.id] : info.est;
        if (atual <= 0) continue;

        const semGiro = info.m10 === 0 && info.m11 === 0;
        const sobra = semGiro ? atual : Math.max(atual - info.ref * 60, 0);

        if (sobra > melhorSobra) {
          melhorSobra = sobra;
          melhor = { loja, info, atual };
        }
      }

      if (!melhor || melhorSobra <= 0) continue;

      const fracionado = /KG|LT|L\b|FRAC/i.test(r.unidade || '');
      const minimo = fracionado ? 0.5 : 2;
      const qtd = Math.min(melhorSobra, precisa);
      if (qtd < minimo) continue;

      recebido.set(chave, (recebido.get(chave) || 0) + qtd);
      origemDe.set(chave, numeroLoja(melhor.loja.id));
      estoques[melhor.loja.id] = melhor.atual - qtd;

      const estDestino = Number(r.estoque) || 0;
      const refDestino = Number(r.ref) || 0;
      const refOrigem = melhor.info.ref;

      mv.push([
        r.sku, r.descricao, numeroLoja(melhor.loja.id), numeroLoja(r.loja_id),
        Number(qtd.toFixed(3)), r.situacao,
        estDestino, Number(refDestino.toFixed(4)),
        estDestino <= 0 ? 0 : Number((estDestino / refDestino).toFixed(2)),
        Number(melhor.atual.toFixed(3)), Number(refOrigem.toFixed(4)),
        refOrigem > 0 ? Number(((melhor.atual - qtd) / refOrigem).toFixed(2)) : null,
        r.marca || '',
      ]);
    }

    const rp = risco.map((r) => {
      const chave = `${r.loja_id}|${r.sku}`;
      const got = recebido.get(chave) || 0;
      const need = Number(r.need) || 0;

      return [
        numeroLoja(r.loja_id), r.sku, r.descricao, Number(Number(r.estoque).toFixed(3)),
        Number(r.m9) || 0, Number(r.m10) || 0, Number(r.m11) || 0,
        Number(Number(r.d3).toFixed(4)), Number(Number(r.d6).toFixed(4)),
        Number(Number(r.ref).toFixed(4)),
        Number(r.estoque) <= 0 ? 0 : Number(r.dias),
        r.situacao, need, Number(got.toFixed(3)),
        origemDe.get(chave) ? `Loja ${origemDe.get(chave)}` : '—',
        Number(Math.max(need - got, 0).toFixed(3)),
        got > 0 ? 'Transferido' : 'Sem origem',
        r.marca || '',
      ];
    });

    const rdMap = new Map();
    for (const r of risco) {
      if (!rdMap.has(r.sku)) rdMap.set(r.sku, { d: r.descricao, m: r.marca || '', l: [null, null, null, null] });
      const item = rdMap.get(r.sku);
      const n = numeroLoja(r.loja_id);
      if (n >= 1 && n <= 4) {
        const est = Number(r.estoque) || 0;
        const ref = Number(r.ref) || 0;
        item.l[n - 1] = [est, Number(ref.toFixed(4)),
          est <= 0 ? 0 : Number((est / ref).toFixed(2))];
      }
    }

    const rd = Array.from(rdMap.entries()).map(([sku, v]) => [sku, v.d, v.l, v.m]);

    const act = {};
    for (const g of giro || []) act[numeroLoja(g.loja_id)] = Number(g.itens) || 0;

    const dados = { mv, rp, rd, act };

    const resposta = await fetch(`assets/relatorio-rupturas.html?v=${Date.now()}`);
    if (!resposta.ok) throw new Error('Modelo do relatório não encontrado.');
    const template = await resposta.text();

    const inicio = template.indexOf('const D=');
    const abre = template.indexOf('{', inicio);
    let nivel = 0;
    let emTexto = false;
    let escape = false;
    let fim = -1;

    for (let i = abre; i < template.length; i += 1) {
      const ch = template[i];
      if (emTexto) {
        if (escape) escape = false;
        else if (ch === '\\') escape = true;
        else if (ch === '"') emTexto = false;
        continue;
      }
      if (ch === '"') emTexto = true;
      else if (ch === '{') nivel += 1;
      else if (ch === '}') {
        nivel -= 1;
        if (nivel === 0) { fim = i; break; }
      }
    }

    if (abre < 0 || fim < 0) throw new Error('Modelo do relatório inválido.');

    const html = template.slice(0, abre) + JSON.stringify(dados) + template.slice(fim + 1);

    botao.textContent = 'Publicando…';

    try {
      const link = await publicarTemporario(html);
      botao.textContent = 'Aguardando o GitHub…';
      await esperarPublicacao(link);
      ui.toast('Relatório publicado: ' + link);
      window.open(link, '_blank');
    } catch (erroPublicacao) {
      console.warn(erroPublicacao);
      ui.toast('Não foi possível publicar (' + erroPublicacao.message
        + '). Abrindo localmente.', 'erro');

      const janela = window.open('', '_blank');
      if (!janela) { ui.toast('Libere pop-ups para ver o relatório.', 'erro'); return; }
      janela.document.write(html);
      janela.document.close();
    }
  } catch (erro) {
    ui.toast(erro.message, 'erro');
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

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
          <label class="campo"><span>Preço de Venda (R$)</span>
            <input id="preco-venda" type="number" step="0.01" min="0"></label>
          <label class="campo"><span>Preço Promocional (R$)</span>
            <input id="preco-promocional" type="number" step="0.01" min="0"></label>
          <label class="campo"><span>Grupo</span>
            <input id="grupo"></label>
          <label class="campo"><span>Tipo de Oferta</span>
            <input id="tipo-oferta" value="${ui.esc(encarte.tipo_oferta || '')}"></label>
          <label class="campo"><span>Mín. CPF</span>
            <input id="min-cpf" type="number" step="1" min="0"></label>
          <label class="campo"><span>Máx. CPF</span>
            <input id="max-cpf" type="number" step="1" min="0"></label>
          <label class="campo"><span>Ativa</span>
            <input id="ativa" type="checkbox" checked></label>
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
        const numeroOuNulo = (id) => {
          const v = corpo.querySelector(id).value;
          return v === '' ? null : Number(v);
        };
        const precoVenda = numeroOuNulo('#preco-venda');
        const precoPromocional = numeroOuNulo('#preco-promocional');
        const base = {
          encarte_id: encarte.id,
          produto_id: escolhido.id,
          sku: escolhido.sku,
          ean: escolhido.ean || null,
          descricao: escolhido.descricao || null,
          unidade: escolhido.unidade || null,
          estoques,
        };

        await criarItemComFallback({
          ...base,
          preco_venda: precoVenda,
          preco_promocional: precoPromocional,
          grupo: corpo.querySelector('#grupo').value.trim() || null,
          tipo_oferta: corpo.querySelector('#tipo-oferta').value.trim() || null,
          min_cpf: numeroOuNulo('#min-cpf'),
          max_cpf: numeroOuNulo('#max-cpf'),
          ativa: corpo.querySelector('#ativa').checked,
        }, { ...base, preco_venda: precoPromocional ?? 0 });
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
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">PREÇO PROMOCIONAL</th>
                ${cabecalhosLojas}
              </tr>
              <tr>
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
              <li><strong>PREÇO DE VENDA</strong> — Preço 1 do Mercafacil, em reais (ex.: 12,90)</li>
              <li><strong>PREÇO PROMOCIONAL</strong> — Preço 2 do Mercafacil, em reais</li>
              <li>Arquivo antigo com <strong>uma coluna de preço só</strong> continua
                valendo: ela entra como <strong>Preço Promocional</strong></li>
              <li>Colunas opcionais: <strong>GRUPO</strong>, <strong>MÍN. CPF</strong>,
                <strong>MÁX. CPF</strong>, <strong>ATIVA</strong> (Sim/Não) e
                <strong>TIPO DE OFERTA</strong></li>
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
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">PREÇO PROMOCIONAL</th>
                ${cabecalhosLojas}
              </tr>
              <tr>
                <th style="padding:6px 12px"></th>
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
              <li><strong>PREÇO DE VENDA</strong> — Preço 1 do Mercafacil, em reais (ex.: 12,90)</li>
              <li><strong>PREÇO PROMOCIONAL</strong> — Preço 2 do Mercafacil, em reais;
                arquivo antigo com uma coluna de preço só entra como promocional</li>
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
      const precosIdx = indicesPrecos(cabecalho);
      const indiceGrupo = indiceDe(['GRUPO']);
      const indiceMinCpf = indiceDe(['MÍN. CPF', 'MIN. CPF', 'MIN CPF', 'MÍN CPF']);
      const indiceMaxCpf = indiceDe(['MÁX. CPF', 'MAX. CPF', 'MAX CPF', 'MÁX CPF']);
      const indiceAtiva = cabecalho.findIndex((h) => h === 'ATIVA');
      const indiceTipoOferta = indiceDe(['TIPO DE OFERTA', 'TIPO OFERTA']);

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

        const textoColuna = (indice) => (indice >= 0
          ? String(linha[indice] || '').trim() : '');
        const numeroColuna = (indice) => (indice >= 0
          && String(linha[indice] ?? '').trim() !== '' ? numero(linha[indice]) : null);
        const ativaTexto = textoColuna(indiceAtiva).toLowerCase();
        registros.push({
          sku,
          estoques,
          precoVenda: numeroColuna(precosIdx.venda),
          precoPromocional: numeroColuna(precosIdx.promo),
          grupo: textoColuna(indiceGrupo) || null,
          minCpf: numeroColuna(indiceMinCpf),
          maxCpf: numeroColuna(indiceMaxCpf),
          ativa: indiceAtiva < 0 || ativaTexto === '' ? null
            : !['não', 'nao', 'n', 'false', '0', 'inativa'].includes(ativaTexto),
          tipoOferta: textoColuna(indiceTipoOferta) || null,
          temGrupo: indiceGrupo >= 0,
          temMinCpf: indiceMinCpf >= 0,
          temMaxCpf: indiceMaxCpf >= 0,
          temAtiva: indiceAtiva >= 0,
          temTipoOferta: indiceTipoOferta >= 0,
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
            id: existente.id,
            estoques: { ...existente.estoques, ...r.estoques },
            precoVenda: r.precoVenda,
            precoPromocional: r.precoPromocional,
            grupo: r.grupo, minCpf: r.minCpf, maxCpf: r.maxCpf,
            ativa: r.ativa, tipoOferta: r.tipoOferta,
            temGrupo: r.temGrupo, temMinCpf: r.temMinCpf,
            temMaxCpf: r.temMaxCpf, temAtiva: r.temAtiva,
            temTipoOferta: r.temTipoOferta,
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
            preco_venda: r.precoVenda,
            preco_promocional: r.precoPromocional,
            grupo: r.grupo,
            min_cpf: r.minCpf,
            max_cpf: r.maxCpf,
            ativa: r.ativa ?? true,
            tipo_oferta: r.tipoOferta,
          });
        }
      }

      let semSql = false;
      const semCamposNovos = (item) => {
        const copia = { ...item, preco_venda: item.preco_promocional ?? 0 };
        delete copia.preco_promocional;
        delete copia.grupo;
        delete copia.min_cpf;
        delete copia.max_cpf;
        delete copia.ativa;
        delete copia.tipo_oferta;
        return copia;
      };

      for (let i = 0; i < novos.length; i += 100) {
        const lote = novos.slice(i, i + 100);
        let { error } = await sb.from('encarte_itens').insert(lote);
        if (error && erroColunaInexistente(error)) {
          semSql = true;
          ({ error } = await sb.from('encarte_itens')
            .insert(lote.map(semCamposNovos)));
        }
        if (error) throw new Error(error.message);
      }

      for (const item of alterados) {
        const campos = { estoques: item.estoques };
        if (item.precoVenda !== null) campos.preco_venda = item.precoVenda;
        if (item.precoPromocional !== null) {
          campos.preco_promocional = item.precoPromocional;
        }
        if (item.temGrupo) campos.grupo = item.grupo;
        if (item.temMinCpf) campos.min_cpf = item.minCpf;
        if (item.temMaxCpf) campos.max_cpf = item.maxCpf;
        if (item.temAtiva && item.ativa !== null) campos.ativa = item.ativa;
        if (item.temTipoOferta) campos.tipo_oferta = item.tipoOferta;
        let { error } = await sb.from('encarte_itens')
          .update(campos).eq('id', item.id);
        if (error && erroColunaInexistente(error)) {
          semSql = true;
          const fallback = { estoques: item.estoques };
          if (item.precoPromocional !== null) {
            fallback.preco_venda = item.precoPromocional;
          }
          ({ error } = await sb.from('encarte_itens')
            .update(fallback).eq('id', item.id));
        }
        if (error) throw new Error(error.message);
      }

      if (semSql) ui.toast(AVISO_SQL_ITEM, 'erro');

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
