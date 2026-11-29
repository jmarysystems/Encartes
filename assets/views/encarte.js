// Detalhe do encarte: produtos com estoque por loja, importação e edição.
import { sb, listar, criar, atualizar, excluir } from '../api.js?v=20261128b';
import * as ui from '../ui.js?v=20261128b';
import { statusDoEncarte } from './encartes.js?v=20261128b';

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

  let itens = await listar('encarte_itens', {
    eq: { encarte_id: encarte.id }, ordem: 'descricao',
  });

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

      <div id="tabela"></div>
    </div>`;

  const alvo = raiz.querySelector('#tabela');

  function desenhar() {
    if (!itens.length) {
      alvo.innerHTML = ui.vazio('Nenhum produto neste encarte. Use "Adicionar item" ou "Importar lista".');
      return;
    }

    const totais = colunas.map((c) => itens.reduce(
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
            ${colunas.map((c) => `<th class="num">${ui.esc(c.codigo)}
              <br><span class="sub">${ui.esc(c.cidade)}</span></th>`).join('')}
            <th rowspan="2" class="num">Total</th>
            <th rowspan="2"></th>
          </tr>
          <tr>${colunas.map(() => '<th class="num sub">ESTOQUE</th>').join('')}</tr>
        </thead>
        <tbody>
          ${itens.map((i) => {
            const total = colunas.reduce(
              (s, c) => s + (Number(i.estoques?.[c.id]) || 0), 0);
            return `<tr>
              <td class="mono">${ui.esc(i.sku)}</td>
              <td class="mono">${ui.esc(i.ean || '—')}</td>
              <td>${ui.esc(i.descricao || '')}</td>
              <td>${ui.esc(i.unidade || '')}</td>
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
          <th colspan="4" class="num">Total (${itens.length} itens)</th>
          ${totais.map((v) => `<th class="num">${ui.num(v, 3)}</th>`).join('')}
          <th class="num">${ui.num(totalGeral, 3)}</th>
          <th></th>
        </tr></tfoot>
      </table></div>`;

    ligar();
  }

  function ligar() {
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

  // ------------------------------------------------------------- adicionar
  raiz.querySelector('#adicionar')?.addEventListener('click', () => {
    const existentes = new Set(itens.map((i) => i.sku));
    let escolhido = null;

    const { fechar, corpo } = ui.modal({
      titulo: 'Adicionar item ao encarte',
      largura: '720px',
      corpo: `
        <label class="campo"><span>Pesquisar produto (SKU, EAN ou descrição)</span>
          <input type="search" id="busca" autofocus placeholder="digite para procurar"></label>
        <div id="resultados" style="max-height:320px;overflow:auto;margin-top:8px"></div>
        <div class="sub" id="selecionado" style="margin-top:8px"></div>
        <div class="linha-acoes" style="margin-top:12px">
          <button type="button" class="botao-primario" id="ok" disabled>Adicionar</button>
          <button type="button" id="cancelar">Cancelar</button>
        </div>`,
    });

    const busca = corpo.querySelector('#busca');
    const resultados = corpo.querySelector('#resultados');
    const selecionado = corpo.querySelector('#selecionado');
    const botaoOk = corpo.querySelector('#ok');
    let temporizador = null;

    async function procurar(termo) {
      const t = termo.trim();
      if (t.length < 2) {
        resultados.innerHTML = '<p class="sub">Digite ao menos 2 caracteres.</p>';
        return;
      }

      resultados.innerHTML = '<p class="sub">Procurando…</p>';
      try {
        const achados = await listar('produtos', {
          select: 'id, sku, ean, descricao, unidade',
          busca: t, ordem: 'sku', limite: 25,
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
      clearTimeout(temporizador);
      temporizador = setTimeout(() => procurar(busca.value), 350);
    });

    corpo.querySelector('#cancelar').addEventListener('click', fechar);
    botaoOk.addEventListener('click', async () => {
      if (!escolhido) return ui.toast('Escolha um produto.', 'erro');
      botaoOk.disabled = true;
      try {
        await criar('encarte_itens', {
          encarte_id: encarte.id,
          produto_id: escolhido.id,
          sku: escolhido.sku,
          ean: escolhido.ean || null,
          descricao: escolhido.descricao || null,
          unidade: escolhido.unidade || null,
          estoques: {},
        });
        fechar();
        ui.toast('Produto adicionado ao encarte.');
        ctx.recarregar();
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botaoOk.disabled = false;
      }
    });
  });

  // ------------------------------------------------------------- importar
  const campoArquivo = raiz.querySelector('#arquivo');

  raiz.querySelector('#importar')?.addEventListener('click', () => campoArquivo.click());

  campoArquivo.addEventListener('change', async () => {
    const arquivo = campoArquivo.files?.[0];
    if (!arquivo) return;

    try {
      ui.toast('Lendo arquivo…');
      const linhas = await lerArquivo(arquivo);
      if (!linhas.length) { ui.toast('Arquivo sem linhas.', 'erro'); return; }

      // cabeçalho -> índices de loja
      const cabecalho = linhas[0].map((c) => String(c || '').trim());
      const mapaColunas = [];
      for (const c of colunas) {
        let indice = cabecalho.findIndex(
          (h) => h === c.nome || h.toUpperCase() === c.nome.toUpperCase());
        if (indice < 0) {
          indice = cabecalho.findIndex(
            (h) => h.toUpperCase() === c.codigo.toUpperCase());
        }
        mapaColunas.push(indice);
      }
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
          const indice = mapaColunas[i];
          if (indice >= 0) estoques[c.id] = numero(linha[indice]);
        });
        registros.push({ sku, estoques });
      }

      if (!registros.length) { ui.toast('Nenhum SKU no arquivo.', 'erro'); return; }

      ui.toast(`Importando ${registros.length} SKU(s)…`);

      // produtos por SKU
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
      const semProduto = skus.filter((s) => !porSku.has(s));

      const atuais = new Map(itens.map((i) => [i.sku, i]));
      const novos = [];
      const alterados = [];

      for (const r of registros) {
        const produto = porSku.get(r.sku);
        if (!produto) continue;

        const existente = atuais.get(r.sku);
        if (existente) {
          alterados.push({ ...existente, estoques: { ...existente.estoques, ...r.estoques } });
        } else {
          novos.push({
            encarte_id: encarte.id,
            produto_id: produto.id,
            sku: produto.sku,
            ean: produto.ean || null,
            descricao: produto.descricao || null,
            unidade: produto.unidade || null,
            estoques: r.estoques,
          });
        }
      }

      for (let i = 0; i < novos.length; i += 100) {
        const { error } = await sb.from('encarte_itens').insert(novos.slice(i, i + 100));
        if (error) throw new Error(error.message);
      }

      for (const item of alterados) {
        const { error } = await sb.from('encarte_itens')
          .update({ estoques: item.estoques }).eq('id', item.id);
        if (error) throw new Error(error.message);
      }

      ui.toast(`${novos.length} novo(s) + ${alterados.length} atualizado(s)`
        + (semProduto.length ? ` · ${semProduto.length} SKU(s) sem cadastro` : ''));

      itens = await listar('encarte_itens', {
        eq: { encarte_id: encarte.id }, ordem: 'descricao',
      });
      desenhar();
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      campoArquivo.value = '';
    }
  });

  // ------------------------------------------------------------- excluir
  raiz.querySelector('#excluir')?.addEventListener('click', async () => {
    if (!window.confirm(`Excluir o encarte "${encarte.nome}" e todos os itens?`)) return;
    try {
      await excluir('encartes', encarte.id);
      ui.toast('Encarte excluído.');
      ctx.irPara('#/encartes');
    } catch (erro) { ui.toast(erro.message, 'erro'); }
  });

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
