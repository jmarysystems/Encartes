// Encartes: lista, cadastro e detalhe da campanha.
import { listar, criar, atualizar, excluir } from '../api.js?v=20261129f';
import * as ui from '../ui.js?v=20261129f';

const hoje = () => new Date().toISOString().slice(0, 10);

export const statusDoEncarte = (encarte) => {
  const fim = (encarte.data_final || '').slice(0, 10);
  if (!fim) return { texto: 'Não finalizado', cor: 'amarelo' };
  return fim < hoje()
    ? { texto: 'Finalizado', cor: 'verde' }
    : { texto: 'Não finalizado', cor: 'amarelo' };
};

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

  const linhas = encartes.map((e) => {
    const st = statusDoEncarte(e);
    return `<tr>
      <td class="mono">${ui.esc(e.codigo)}</td>
      <td>${ui.esc(e.nome)}</td>
      <td>${e.data_inicial ? ui.dataBR(e.data_inicial) : '—'}</td>
      <td>${e.data_final ? ui.dataBR(e.data_final) : '—'}</td>
      <td>${ui.badge(st.texto, st.cor)}</td>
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
          <th>Data final</th><th>Status</th><th></th></tr></thead>
        <tbody>${linhas}</tbody>
      </table></div>` : ui.vazio('Nenhum encarte criado ainda.')}
    </div>`;

  function abrirFormulario(registro) {
    const editando = !!registro.id;
    const { fechar, corpo } = ui.modal({
      titulo: editando ? 'Editar encarte' : 'Novo encarte',
      largura: '600px',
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

      try {
        if (editando) {
          await atualizar('encartes', registro.id, {
            nome, data_inicial: inicio, data_final: fim,
            atualizado_em: new Date().toISOString(),
          });
          ui.toast('Encarte atualizado.');
          fechar();
          ctx.recarregar();
        } else {
          const novo = await criar('encartes', {
            codigo: codigo || proximoCodigo(encartes),
            nome, data_inicial: inicio, data_final: fim,
            criado_por: ctx.perfil?.id || null,
          });
          ui.toast('Encarte criado.');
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
