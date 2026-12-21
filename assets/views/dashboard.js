// Dashboard de encartes: resumo geral, por mês e por encarte.
import { listar } from '../api.js?v=20261221a';
import * as ui from '../ui.js?v=20261221a';
import { statusDoEncarte } from './encartes.js?v=20261221a';

const mesDe = (data) => {
  if (!data) return 'Sem data';
  const [ano, mes] = String(data).slice(0, 10).split('-');
  const nomes = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const nome = nomes[Number(mes) - 1] || mes;
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${ano}`;
};

export async function render(raiz, ctx) {
  ctx.setTitulo('Dashboard');

  const [encartes, itens] = await Promise.all([
    listar('encartes', { ordem: 'data_inicial', asc: false }),
    listar('encarte_itens', { select: 'id, encarte_id, estoques' }),
  ]);

  const itensPorEncarte = new Map();
  for (const i of itens) {
    const atual = itensPorEncarte.get(i.encarte_id) || { itens: 0, estoque: 0 };
    atual.itens += 1;
    for (const v of Object.values(i.estoques || {})) {
      atual.estoque += Number(v) || 0;
    }
    itensPorEncarte.set(i.encarte_id, atual);
  }

  let finalizados = 0;
  let emAndamento = 0;
  const porMes = new Map();

  for (const e of encartes) {
    const st = statusDoEncarte(e);
    if (st.finalizado) finalizados += 1;
    else emAndamento += 1;

    const chave = mesDe(e.data_inicial);
    const dados = itensPorEncarte.get(e.id) || { itens: 0, estoque: 0 };
    const atual = porMes.get(chave) || { encartes: 0, itens: 0, estoque: 0 };
    atual.encartes += 1;
    atual.itens += dados.itens;
    atual.estoque += dados.estoque;
    porMes.set(chave, atual);
  }

  const totalItens = itens.length;
  const totalEstoque = [...itensPorEncarte.values()]
    .reduce((s, d) => s + d.estoque, 0);

  const linhasMes = [...porMes.entries()].map(([mes, d]) => `<tr>
    <td>${ui.esc(mes)}</td>
    <td class="num">${ui.num(d.encartes, 0)}</td>
    <td class="num">${ui.num(d.itens, 0)}</td>
    <td class="num">${ui.num(d.estoque, 0)}</td>
  </tr>`).join('');

  const temCanal = encartes.some((e) => 'canal' in e);
  const temTipo = encartes.some((e) => 'tipo_oferta' in e);
  const linhasEncarte = encartes.map((e) => {
    const st = statusDoEncarte(e);
    const d = itensPorEncarte.get(e.id) || { itens: 0, estoque: 0 };
    return `<tr>
      <td class="mono">${ui.esc(e.codigo)}</td>
      <td>${ui.esc(e.nome)}</td>
      <td>${e.data_inicial ? ui.dataBR(e.data_inicial) : '—'}</td>
      <td>${e.data_final ? ui.dataBR(e.data_final) : '—'}</td>
      <td>${ui.badge(st.texto, st.cor)}</td>
      ${temCanal ? `<td>${ui.esc(e.canal || '—')}</td>` : ''}
      ${temTipo ? `<td>${ui.esc(e.tipo_oferta || '—')}</td>` : ''}
      <td class="num">${ui.num(d.itens, 0)}</td>
      <td class="num">${ui.num(d.estoque, 0)}</td>
      <td class="acoes"><a class="botao-pequeno" href="#/encarte/${encodeURIComponent(e.id)}">Abrir</a></td>
    </tr>`;
  }).join('');

  raiz.innerHTML = `
    <div class="kpis">
      <div class="kpi">
        <div class="rotulo">Encartes</div>
        <div class="valor">${ui.num(encartes.length, 0)}</div>
        <div class="detalhe">${finalizados} finalizado(s) · ${emAndamento} em andamento</div>
      </div>
      <div class="kpi">
        <div class="rotulo">Itens nos encartes</div>
        <div class="valor">${ui.num(totalItens, 0)}</div>
        <div class="detalhe">produtos vinculados</div>
      </div>
      <div class="kpi">
        <div class="rotulo">Estoque total</div>
        <div class="valor">${ui.num(totalEstoque, 0)}</div>
        <div class="detalhe">soma das lojas</div>
      </div>
      <div class="kpi">
        <div class="rotulo">Em andamento</div>
        <div class="valor">${ui.num(emAndamento, 0)}</div>
        <div class="detalhe">ainda dentro do período</div>
      </div>
    </div>

    <div class="cartao">
      <h2>Resumo por mês</h2>
      ${porMes.size ? `<div class="tabela-rolagem"><table>
        <thead><tr><th>Mês</th><th class="num">Encartes</th>
          <th class="num">Itens</th><th class="num">Estoque</th></tr></thead>
        <tbody>${linhasMes}</tbody>
      </table></div>` : ui.vazio('Nenhum encarte cadastrado.')}
    </div>

    <div class="cartao">
      <h2>Resumo por encarte</h2>
      ${encartes.length ? `<div class="tabela-rolagem"><table>
        <thead><tr><th>Código</th><th>Nome</th><th>Início</th><th>Fim</th>
          <th>Status</th>${temCanal ? '<th>Canal</th>' : ''}${temTipo ? '<th>Tipo de Oferta</th>' : ''}
          <th class="num">Itens</th><th class="num">Estoque</th>
          <th></th></tr></thead>
        <tbody>${linhasEncarte}</tbody>
      </table></div>` : ui.vazio('Nenhum encarte cadastrado.')}
    </div>`;
}
