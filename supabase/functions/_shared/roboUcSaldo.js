/**
 * O que o robô da UC saldo faz com a estratégia de cada usina (estrategiaSaldo.js).
 * Só decide; quem grava é a Edge Function robo-uc-saldo, pelas RPCs do banco.
 *
 *   agir         troca a UC saldo, gera a lista já liberada (dentro da antecedência)
 *   sincronizar  a lista da estratégia concluiu: o cadastro passa a ter a ordem dela
 *   avisar       falta a equipe: enviar com login, lista anterior aberta, cadastro incompleto
 *   esperar      ainda não é hora (`em` diz a data em que ele age)
 *   nada         não há o que fazer
 */
export const ANTECEDENCIA_PADRAO = 10;

const DIA = 86400000;
const soData = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const diasEntre = (a, b) => Math.round((soData(b) - soData(a)) / DIA);

/** @param {ReturnType<import('./estrategiaSaldo.js').estrategiaSaldo>} e */
export function decidirAcao(e, { hoje = new Date(), antecedencia = ANTECEDENCIA_PADRAO } = {}) {
    if (!e?.disponivel) return { acao: 'nada', motivo: e?.motivo || 'sem_dados' };
    if (e.situacao === 'em_vigor') {
        return e.cadastroForaDaLista ? { acao: 'sincronizar', motivo: 'lista_concluida' } : { acao: 'nada', motivo: 'em_vigor' };
    }
    if (e.situacao !== 'ajustar') return { acao: 'nada', motivo: e.situacao };

    const dias = diasEntre(hoje, e.envioAte);
    const perto = dias <= antecedencia;
    const prazo = { envioAte: e.envioAte, dias };
    // Lista pronta: daqui em diante é o login da equipe no portal.
    if (e.passos.gerar && !(e.listaPresa && perto)) return { acao: 'avisar', motivo: 'enviar', urgente: perto, ...prazo };
    if (!perto) {
        const em = new Date(e.envioAte.getFullYear(), e.envioAte.getMonth(), e.envioAte.getDate() - antecedencia);
        return { acao: 'esperar', motivo: 'antes_do_prazo', em, ...prazo };
    }
    if (e.listaAnterior) return { acao: 'avisar', motivo: 'lista_anterior', urgente: true, ...prazo };
    if (e.semDiaLeitura) return { acao: 'avisar', motivo: 'sem_dia_leitura', urgente: true, ...prazo };
    return { acao: 'agir', motivo: 'prazo', ...prazo };
}

const data = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

/** Uma frase, para a tela e o registro. */
export function textoDaAcao(d, e) {
    const uc = e?.ucSaldo ? `UC ${e.ucSaldo.numero}` : '';
    const protocolo = e?.listaAnterior?.protocolo ? ` (protocolo ${e.listaAnterior.protocolo})` : '';
    const textos = {
        agir: () => `Põe a ${uc} como UC saldo, no fim da fila, e gera a lista. Envio até ${data(d.envioAte)}.`,
        sincronizar: () => 'Passa para o cadastro a ordem da lista concluída.',
        esperar: () => `Em ${data(d.em)}, põe a ${uc} como UC saldo, no fim da fila, e gera a lista. Envio até ${data(d.envioAte)}.`,
        enviar: () => `Lista pronta com a ${uc}. Falta enviar no portal, com login, até ${data(d.envioAte)}.`,
        lista_anterior: () => `A lista anterior${protocolo} ainda não concluiu. A nova precisa sair até ${data(d.envioAte)}.`,
        sem_dia_leitura: () => 'A geradora está sem dia de leitura no cadastro. Preencha para o robô calcular o prazo.',
        andamento: () => `Lista com a ${uc} em processamento na distribuidora.`,
        em_vigor: () => `Estratégia em vigor com a ${uc}.`,
        sem_overbook: () => 'Sem overbook: nada a fazer.',
        sem_ganho: () => 'A fila de hoje já dá o melhor resultado.',
        sem_candidata: () => 'Nenhuma UC conectada e em dia pode ser a UC saldo.',
        sem_beneficiarias: () => 'Sem UC beneficiária.',
        sem_geracao: () => 'Sem geração estimada no cadastro.',
        porcentagem: () => 'Rateio por porcentagem: fora da estratégia.',
        usina_inativa: () => 'Usina não está gerando.',
    };
    const f = textos[d.acao] || textos[d.motivo];
    const falta = e?.faltaEnergia ? ' Falta energia em qualquer ordem: é preciso passar UC para outra usina.' : '';
    return (f ? f() : 'Nada a fazer.') + falta;
}
