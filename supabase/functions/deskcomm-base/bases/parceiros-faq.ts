/**
 * FAQ da Paula (Parceiros) no DeskcommCRM
 * (spec docs/superpowers/specs/2026-12-07-paula-parceiros-design.md §1).
 * Em .ts porque a Edge Function so publica arquivo importado.
 * So mecanismo e caminho no app: NENHUM numero aqui. Percentuais, precos de licenca e valores do
 * parceiro vem das ferramentas b2w_programa_parceiros e b2w_parceiro, lidas ao vivo do CRM.
 * Fonte do passo a passo: guia do app (apps.b2wenergia.com.br/guiadousuario, versao 1.91.0).
 */
export const FAQ_PARCEIROS = `## Pergunta: O que é um parceiro da B2W Energia? Parceiro e originador são a mesma coisa?
## Resposta: Sim, parceiro e originador são a mesma coisa. O parceiro (Parceiro Power) é quem divulga a B2W Energia, indica contas de energia para a Energia por Assinatura e ganha comissão sobre os clientes que trouxe. Não é preciso ser assinante para ser parceiro.

## Pergunta: Quais são os cargos de parceiro?
## Resposta: São quatro: Parceiro Power Free (PPF), que é o cargo de entrada; Parceiro Power Premium (PPP); Parceiro Power Embaixador (PPE); e Originador Líder, que além de indicar clientes monta a própria equipe de parceiros. Os percentuais e o preço da licença de cada cargo estão nas regras do programa (b2w_programa_parceiros).

## Pergunta: Como faço para ser parceiro?
## Resposta: O cadastro é pelo app da B2W Energia. Se alguém da B2W te indicou, use o link de convite dessa pessoa: assim você já entra na equipe dela. Sem indicação, baixe o app (Android: https://play.google.com/store/apps/details?id=com.b2wenergia.app ; iPhone: https://apps.apple.com/br/app/b2w-energia/id6839358267) e faça o cadastro de parceiro. O cadastro começa como Parceiro Power Free.

## Pergunta: Preciso pagar para ser parceiro?
## Resposta: Para começar, não: o cargo de entrada (PPF) não tem licença. Os cargos acima têm uma licença anual, que aumenta os percentuais de ganho. Sem a licença paga, o parceiro ganha como PPF. O preço de cada licença está nas regras do programa.

## Pergunta: Como o parceiro ganha? O que é Start e o que é recorrência?
## Resposta: O ganho é um percentual sobre a energia que o cliente indicado compensa, calculado pela tarifa cheia da concessionária, sem descontos. Start é pago no começo do cliente, até completar um limite ligado ao consumo médio dele. Recorrência é paga todo mês, enquanto o cliente e o parceiro estiverem ativos. Cada plano diz se paga Start, recorrência ou os dois (híbrido: primeiro o Start, depois a recorrência).

## Pergunta: O que são os níveis L1, L2 e L3?
## Resposta: L1 é o cliente que o próprio parceiro indicou. L2 é o cliente indicado por um parceiro da equipe dele. L3 é um nível abaixo. Cada cargo ganha em um número de níveis diferente; os percentuais estão nas regras do programa.

## Pergunta: Como indico um cliente pelo app?
## Resposta: No app, abra o Home Connect (barra de baixo) e toque em Cadastrar Novo Assinante. São 5 passos: enviar a conta de energia do cliente (foto ou PDF, o app lê sozinho a UC, a distribuidora e o consumo), conferir a UC e escolher o plano, enviar o documento do cliente (CNH ou RG; empresa também o Cartão CNPJ ou o Contrato Social), conferir os dados e enviar o contrato. Só o cliente assina. O cadastro entra direto na rede do parceiro.

## Pergunta: E se eu preferir que o cliente faça a adesão sozinho?
## Resposta: Mande o seu link de Parceiro Power, pelos botões Copiar, QR Code, WhatsApp ou Compartilhar do Home Connect. Quem assinar pelo seu link também entra na sua rede.

## Pergunta: A adesão do cliente parou no meio. E agora?
## Resposta: O cadastro fica salvo. Volte em Cadastrar Novo Assinante e, em Minha rede de clientes, toque em Continuar adesão (faltam dados ou documentos) ou Reenviar contrato (o cliente ainda não assinou).

## Pergunta: A leitura da conta de energia deu errado.
## Resposta: A conta precisa aparecer inteira na foto, sem dobras e com boa luz; o PDF da distribuidora costuma ler melhor. Se algo vier errado, use Ler outra conta. Hoje o app lê contas da Neoenergia Cosern.

## Pergunta: Como convido um parceiro para a minha equipe?
## Resposta: Quem monta equipe é o Originador Líder. No Home Connect, toque em Cadastrar Parceiro Power (cartão de borda amarela), preencha nome, e-mail e WhatsApp do convidado e toque em Registrar convite. Depois mande o link pelos botões Copiar, WhatsApp, Compartilhar ou QR Code. Quando ele se cadastrar como parceiro, com o e-mail ou o WhatsApp informados, entra na sua equipe.

## Pergunta: Como acompanho os convites que mandei?
## Resposta: Na mesma tela, em Meus indicados: Aguardando (ainda não se cadastrou; dá para reenviar ou cancelar), Na equipe (já é parceiro da sua equipe) e Cancelado.

## Pergunta: Onde vejo minhas comissões e meus clientes?
## Resposta: No Home Connect: no topo ficam Clientes ativos e Comissões (o valor acumulado pelos seus clientes). Em Cadastrar Novo Assinante, Minha rede de clientes mostra a etapa de cada cliente: Interessado, Em adesão, Assinatura e Ativo. O sino de notificações avisa quando entra um assinante na rede, quando alguém da rede paga a fatura e quando sai um Bônus Start.

## Pergunta: Quando a comissão é paga?
## Resposta: A comissão nasce quando o cliente indicado paga a fatura. A data e a forma do repasse ao parceiro são confirmadas pela equipe: se a pessoa perguntar quando cai, mostre o valor a receber e passe para a equipe confirmar a data.

## Pergunta: Por que a comissão de um cliente ainda não apareceu?
## Resposta: A comissão só é lançada quando o cliente está ativo e paga a fatura. Cliente ainda em adesão, aguardando assinatura ou sem a primeira fatura paga ainda não gera comissão. Se o parceiro acha que deveria ter recebido um valor, é contestação: passe para a equipe.

## Pergunta: Como renovo ou subo de cargo?
## Resposta: A licença tem vencimento anual. Quando há boleto da licença, ele fica disponível no app. Para subir de cargo ou tratar exceção (desconto, voucher, troca de líder), a equipe da B2W cuida: passe para a equipe.

## Pergunta: Troquei de número de celular. O que faço?
## Resposta: O atendimento reconhece o parceiro pelo telefone cadastrado. Se o número mudou, a equipe atualiza o cadastro: passe para a equipe.

## Pergunta: Sou assinante e tenho dúvida da minha conta de luz ou do Assinante Connect.
## Resposta: Isso não é do programa de parceiros. Avise que a equipe de atendimento ao assinante vai ajudar e passe para a equipe.

## Pergunta: Tem um guia do app?
## Resposta: Tem: https://apps.b2wenergia.com.br/guiadousuario mostra, com telas, como cadastrar a conta de um indicado, convidar parceiro, cadastrar a própria conta e acompanhar indicações e recebimentos.

## Pergunta: A B2W pede pagamento para liberar ganhos?
## Resposta: Não. A B2W Energia não pede Pix, depósito ou qualquer pagamento antes de um contrato assinado e não oferece ganhos por tarefas ou missões. Na dúvida, fale com a equipe por este WhatsApp.
`
