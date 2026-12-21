// Encartes: lista, cadastro e detalhe da campanha.
import { listar, criar, atualizar, excluir } from '../api.js?v=20261221a';
import * as ui from '../ui.js?v=20261221a';

const hoje = () => new Date().toISOString().slice(0, 10);

const CORES_STATUS = {
  ativa: 'verde', ativo: 'verde', agendada: 'azul', agendado: 'azul',
  pausada: 'amarelo', pausado: 'amarelo', finalizada: 'neutro',
  finalizado: 'neutro', encerrada: 'neutro', encerrado: 'neutro',
  cancelada: 'vermelho', cancelado: 'vermelho',
};

// Status gravado (Mercafacil) tem prioridade; sem a coluna/valor, vale a data.
export const statusDoEncarte = (encarte) => {
  const gravado = String(encarte?.status || '').trim();
  if (gravado) {
    const chave = gravado.toLowerCase();
    return {
      texto: gravado,
      cor: CORES_STATUS[chave] || 'neutro',
      finalizado: ['finalizada', 'finalizado', 'encerrada', 'encerrado',
        'cancelada', 'cancelado'].includes(chave),
    };
  }
  const fim = (encarte.data_final || '').slice(0, 10);
  if (!fim) return { texto: 'Não finalizado', cor: 'amarelo', finalizado: false };
  return fim < hoje()
    ? { texto: 'Finalizado', cor: 'verde', finalizado: true }
    : { texto: 'Não finalizado', cor: 'amarelo', finalizado: false };
};

const erroColunaInexistente = (erro) => /could not find|schema cache|does not exist|pgrst204|column .* (of|in)/i
  .test(String(erro?.message || erro || ''));

const AVISO_SQL = 'Falta rodar o SQL dos campos novos do Mercafacil '
  + '(encartes-mercafacil.sql): o encarte foi salvo sem os campos novos.';

export function proximoCodigo(encartes) {
  const ano = new Date().getFullYear();
  const prefixo = `ENC-${ano}-`;
  const numeros = encartes
    .filter((e) => (e.codigo || '').startsWith(prefixo))
    .map((e) => Number((e.codigo || '').slice(prefixo.length)) || 0);
  const proximo = (numeros.length ? Math.max(...numeros) : 0) + 1;
  return `${prefixo}${String(proximo).padStart(5, '0')}`;
}

export async function render(raiz, ctx) {
  ctx.setTitulo('Encartes');

  const podeCriar = ctx.pode('encarte', 'cadastrar') || ctx.pode('encarte', 'editar');
  const podeExcluir = ctx.pode('encarte', 'excluir');

  const encartes = await listar('encartes', { ordem: 'data_inicial', asc: false });

  // Colunas novas só aparecem depois do SQL (quando a coluna vem na consulta).
  const temCanal = encartes.some((e) => 'canal' in e);
  const temTipo = encartes.some((e) => 'tipo_oferta' in e);

  const linhas = encartes.map((e) => {
    const st = statusDoEncarte(e);
    return `<tr>
      <td class="mono">${ui.esc(e.codigo)}</td>
      <td>${ui.esc(e.nome)}${e.descricao
        ? `<br><span class="sub">${ui.esc(e.descricao)}</span>` : ''}</td>
      <td>${e.data_inicial ? ui.dataBR(e.data_inicial) : '—'}</td>
      <td>${e.data_final ? ui.dataBR(e.data_final) : '—'}</td>
      <td>${ui.badge(st.texto, st.cor)}</td>
      ${temCanal ? `<td>${ui.esc(e.canal || '—')}</td>` : ''}
      ${temTipo ? `<td>${ui.esc(e.tipo_oferta || '—')}</td>` : ''}
      <td class="acoes">
        <a class="botao-pequeno" href="#/encarte/${encodeURIComponent(e.id)}">Abrir</a>
        ${podeCriar ? `<button type="button" class="botao-pequeno"
          data-editar="${ui.esc(e.id)}">Editar</button>` : ''}
        ${podeExcluir ? `<button type="button" class="botao-pequeno botao-perigo"
          data-excluir="${ui.esc(e.id)}">Excluir</button>` : ''}
      </td>
    </tr>`;
  }).join('');

  raiz.innerHTML = `
    <div class="cartao">
      <div class="cartao-topo">
        <h2>${encartes.length} encarte(s)</h2>
        ${podeCriar ? '<button type="button" class="botao-primario" id="novo">Novo encarte</button>' : ''}
      </div>
      ${encartes.length ? `<div class="tabela-rolagem"><table>
        <thead><tr><th>Código</th><th>Nome do encarte</th><th>Data inicial</th>
          <th>Data final</th><th>Status</th>
          ${temCanal ? '<th>Canal</th>' : ''}${temTipo ? '<th>Tipo de Oferta</th>' : ''}
          <th></th></tr></thead>
        <tbody>${linhas}</tbody>
      </table></div>` : ui.vazio('Nenhum encarte criado ainda.')}
    </div>`;

  function abrirFormulario(registro) {
    const editando = !!registro.id;
    const { fechar, corpo } = ui.modal({
      titulo: editando ? 'Editar encarte' : 'Novo encarte',
      largura: '760px',
      corpo: `
        <label class="campo"><span>Código</span>
          <input id="codigo" value="${ui.esc(registro.codigo || proximoCodigo(encartes))}"
                 ${editando ? 'readonly' : ''}></label>
        <label class="campo"><span>Nome do encarte *</span>
          <input id="nome" value="${ui.esc(registro.nome || '')}"
                 placeholder="ex.: Encarte de Natal"></label>
        <div class="grade grade-2">
          <label class="campo"><span>Data inicial *</span>
            <input id="data_inicial" type="date" value="${ui.esc(
              (registro.data_inicial || hoje()).slice(0, 10))}"></label>
          <label class="campo"><span>Data final *</span>
            <input id="data_final" type="date" value="${ui.esc(
              (registro.data_final || hoje()).slice(0, 10))}"></label>
        </div>
        <label class="campo"><span>Descrição</span>
          <input id="descricao" value="${ui.esc(registro.descricao || '')}"
                 placeholder="ex.: NATAL NO CLAECK"></label>
        <div class="grade grade-2">
          <label class="campo"><span>Canal</span>
            <input id="canal" list="canais" value="${ui.esc(registro.canal || '')}"
                   placeholder="ex.: Loja Fisica (Clube)">
            <datalist id="canais">
              <option value="Loja Fisica (Clube)"></option>
              <option value="Loja Física"></option>
              <option value="E-commerce"></option>
            </datalist></label>
          <label class="campo"><span>Tipo de Oferta</span>
            <input id="tipo_oferta" list="tipos-oferta"
                   value="${ui.esc(registro.tipo_oferta || '')}"
                   placeholder="ex.: Desconto Absoluto">
            <datalist id="tipos-oferta">
              <option value="Desconto Absoluto"></option>
              <option value="Desconto Percentual"></option>
              <option value="Leve e Pague"></option>
              <option value="Combo"></option>
            </datalist></label>
          <label class="campo"><span>Status</span>
            <input id="status" list="status-oferta"
                   value="${ui.esc(registro.status || '')}"
                   placeholder="ex.: Ativa">
            <datalist id="status-oferta">
              <option value="Ativa"></option>
              <option value="Agendada"></option>
              <option value="Pausada"></option>
              <option value="Finalizada"></option>
            </datalist></label>
          <label class="campo"><span>Lojas Participantes</span>
            <input id="lojas_participantes"
                   value="${ui.esc(registro.lojas_participantes || '')}"
                   placeholder="ex.: 01,02,03,04"></label>
          <label class="campo"><span>Segmento Público</span>
            <input id="segmento_publico"
                   value="${ui.esc(registro.segmento_publico || '')}"></label>
          <label class="campo"><span>Origem</span>
            <input id="origem" value="${ui.esc(registro.origem || '')}"
                   ${registro.origem ? 'readonly' : ''}></label>
          <label class="campo"><span>Origem ID</span>
            <input id="origem_id" value="${ui.esc(registro.origem_id || '')}"
                   ${registro.origem_id ? 'readonly' : ''}></label>
        </div>
        <div class="grade grade-3">
          <label class="campo"><span>Horário Personalizado</span>
            <input id="horario_personalizado" type="checkbox"
                   ${registro.horario_personalizado ? 'checked' : ''}></label>
          <label class="campo"><span>Oferta Relâmpago</span>
            <input id="oferta_relampago" type="checkbox"
                   ${registro.oferta_relampago ? 'checked' : ''}></label>
          <label class="campo"><span>Campanha Ativável</span>
            <input id="campanha_ativavel" type="checkbox"
                   ${registro.campanha_ativavel ? 'checked' : ''}></label>
        </div>
        <div class="linha-acoes" style="margin-top:12px">
          <button type="button" class="botao-primario" id="salvar">${
            editando ? 'Salvar' : 'Criar encarte'}</button>
          <button type="button" id="cancelar">Cancelar</button>
        </div>
        <div class="sub" id="info" style="margin-top:8px"></div>`,
    });

    corpo.querySelector('#cancelar').addEventListener('click', fechar);

    corpo.querySelector('#salvar').addEventListener('click', async () => {
      const codigo = corpo.querySelector('#codigo').value.trim();
      const nome = corpo.querySelector('#nome').value.trim();
      const inicio = corpo.querySelector('#data_inicial').value;
      const fim = corpo.querySelector('#data_final').value;
      const info = corpo.querySelector('#info');

      if (!nome) { ui.toast('Informe o nome do encarte.', 'erro'); return; }
      if (!inicio || !fim) { ui.toast('Informe as datas.', 'erro'); return; }
      if (fim < inicio) { ui.toast('A data final não pode ser menor que a inicial.', 'erro'); return; }

      const botao = corpo.querySelector('#salvar');
      botao.disabled = true;
      botao.textContent = 'Salvando…';

      const textoOuNulo = (id) => corpo.querySelector(id).value.trim() || null;
      const novos = {
        descricao: textoOuNulo('#descricao'),
        canal: textoOuNulo('#canal'),
        tipo_oferta: textoOuNulo('#tipo_oferta'),
        status: textoOuNulo('#status'),
        lojas_participantes: textoOuNulo('#lojas_participantes'),
        segmento_publico: textoOuNulo('#segmento_publico'),
        origem: textoOuNulo('#origem'),
        origem_id: textoOuNulo('#origem_id'),
        horario_personalizado: corpo.querySelector('#horario_personalizado').checked,
        oferta_relampago: corpo.querySelector('#oferta_relampago').checked,
        campanha_ativavel: corpo.querySelector('#campanha_ativavel').checked,
      };

      try {
        if (editando) {
          const base = {
            nome, data_inicial: inicio, data_final: fim,
            atualizado_em: new Date().toISOString(),
          };
          let semSql = false;
          try {
            await atualizar('encartes', registro.id, { ...base, ...novos });
          } catch (erro) {
            if (!erroColunaInexistente(erro)) throw erro;
            await atualizar('encartes', registro.id, base);
            semSql = true;
          }
          ui.toast(semSql ? AVISO_SQL : 'Encarte atualizado.', semSql ? 'erro' : 'ok');
          fechar();
          ctx.recarregar();
        } else {
          const base = {
            codigo: codigo || proximoCodigo(encartes),
            nome, data_inicial: inicio, data_final: fim,
            criado_por: ctx.perfil?.id || null,
          };
          let novo;
          let semSql = false;
          try {
            novo = await criar('encartes', { ...base, ...novos });
          } catch (erro) {
            if (!erroColunaInexistente(erro)) throw erro;
            novo = await criar('encartes', base);
            semSql = true;
          }
          ui.toast(semSql ? AVISO_SQL : 'Encarte criado.', semSql ? 'erro' : 'ok');
          fechar();
          ctx.irPara(`#/encarte/${encodeURIComponent(novo.id)}`);
        }
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        if (info) info.textContent = erro.message;
        botao.disabled = false;
        botao.textContent = editando ? 'Salvar' : 'Criar encarte';
      }
    });
  }

  raiz.querySelector('#novo')?.addEventListener('click', () => abrirFormulario({}));

  for (const b of raiz.querySelectorAll('[data-editar]')) {
    b.addEventListener('click', () => {
      const encarte = encartes.find((e) => e.id === b.dataset.editar);
      if (encarte) abrirFormulario(encarte);
    });
  }

  for (const b of raiz.querySelectorAll('[data-excluir]')) {
    b.addEventListener('click', async () => {
      const encarte = encartes.find((e) => e.id === b.dataset.excluir);
      if (!encarte) return;
      if (!window.confirm(`Excluir o encarte "${encarte.nome}" e todos os seus itens?`)) return;
      try {
        await excluir('encartes', encarte.id);
        ui.toast('Encarte excluído.');
        ctx.recarregar();
      } catch (erro) { ui.toast(erro.message, 'erro'); }
    });
  }
}
