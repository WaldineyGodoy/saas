/**
 * FAQ da Clara (Assinantes) no DeskcommCRM
 * (spec docs/superpowers/specs/2026-12-11-clara-assinantes-design.md §5).
 * Em .ts porque a Edge Function so publica arquivo importado.
 * So mecanismo e caminho: NENHUM valor aqui. Valores, desconto, vencimento e linhas da fatura vem
 * das ferramentas b2w_assinante e b2w_segunda_via, lidas ao vivo do CRM.
 */
export const FAQ_ASSINANTES = `## Pergunta: Como funciona a Energia por Assinatura da B2W?
## Resposta: A B2W tem usinas de energia solar que injetam energia na rede da distribuidora. Essa energia vira créditos, que a distribuidora desconta na conta de luz da unidade consumidora (UC) do assinante. O assinante paga à B2W pela energia compensada, com desconto sobre a tarifa da distribuidora, e economiza todo mês sem obra nem instalação.

## Pergunta: Por que recebo duas contas, uma da distribuidora e uma da B2W?
## Resposta: A conta da distribuidora continua chegando e traz os itens da própria distribuidora, como o custo de disponibilidade e encargos, e a iluminação pública conforme o caso. A composição varia por UC e por mês. A fatura da B2W cobra a energia que veio da usina, já com o seu desconto, e também a parte do consumo que os créditos da usina não cobriram. Eu confiro com você as linhas da sua fatura em vez de supor.

## Pergunta: O que significa cada linha da fatura da B2W?
## Resposta: Consumo é quanto a UC consumiu no mês, em kWh. Consumo compensado é a parte que veio da usina da B2W. A tarifa é a da distribuidora, usada como base. O desconto é o seu desconto de assinante sobre a energia compensada. Tarifa mínima ou excedentes é a energia que os créditos da usina não cobriram. Iluminação pública, outros lançamentos e parcelamento aparecem como linhas próprias quando existem. O parcelamento só entra quando é repassado. A economia é quanto você deixou de pagar comparado com a conta sem a assinatura. O valor a pagar é o total da fatura da B2W.

## Pergunta: O que é o saldo de kWh?
## Resposta: Quando a usina gera mais créditos do que a UC usa no mês, a sobra fica como saldo na distribuidora e costuma ser usada nos meses seguintes. Prazos e regras dos créditos seguem a regulamentação e a distribuidora.

## Pergunta: O que é a taxa mínima ou custo de disponibilidade?
## Resposta: O custo de disponibilidade é um valor mínimo que a distribuidora cobra de toda UC, mesmo quando o consumo é todo compensado. Ele depende do tipo de ligação (monofásica, bifásica ou trifásica) e fica na conta da distribuidora. Não é a mesma coisa que uma linha chamada tarifa mínima ou excedentes na fatura da B2W: essa linha é a parte do consumo que os créditos da usina não cobriram.

## Pergunta: A iluminação pública é compensada pelos créditos?
## Resposta: Não. A contribuição de iluminação pública é da prefeitura, cobrada pela distribuidora, e não é abatida pelos créditos de energia. Ela aparece na conta da distribuidora e, conforme a fatura, também como uma linha da fatura da B2W.

## Pergunta: Como tiro a segunda via da fatura da B2W?
## Resposta: Pelo WhatsApp, eu envio o link do boleto, o Pix copia e cola e a linha digitável. Também dá para ver e pagar as faturas no app da B2W: https://apps.b2wenergia.com.br

## Pergunta: Paguei a fatura. Em quanto tempo o pagamento aparece?
## Resposta: Pix aparece na hora ou em poucos minutos. Boleto leva até três dias úteis para compensar no banco. Se passar desse prazo e ainda aparecer em aberto, eu registro um pedido para a equipe conferir o pagamento.

## Pergunta: Minha fatura venceu. O que acontece?
## Resposta: O boleto pode ser pago pelo link da fatura, e vale o valor que aparece ao abrir o link. O Pix e a linha digitável ficam disponíveis no app e no site. Com o atraso, a B2W manda lembretes. Atrasos longos podem levar à suspensão do desconto, ao envio para cobrança e ao cancelamento do benefício na unidade. Se precisar de ajuda para regularizar, eu registro um pedido de parcelamento para a equipe avaliar.

## Pergunta: Posso parcelar uma fatura em atraso?
## Resposta: O parcelamento é avaliado pela equipe. Eu registro o pedido com o número de parcelas que você quer e a equipe retorna em até dois dias úteis com a proposta.

## Pergunta: Posso mudar o dia de vencimento?
## Resposta: Sim, mediante análise. Eu registro o pedido com o dia que você prefere e a equipe retorna em até dois dias úteis.

## Pergunta: Acho que minha fatura veio errada. O que faço?
## Resposta: Fale comigo: eu confiro com você as linhas da fatura. Se o erro continuar, eu abro uma contestação para a equipe, que retorna em até dois dias úteis.

## Pergunta: O que significa minha UC estar desconectada?
## Resposta: A UC deixou de receber créditos das usinas da B2W e o desconto deixa de ser aplicado. A partir daí a conta passa a ser cobrada integralmente pela distribuidora. Eventuais saldos e créditos já compensados até a data seguem as regras do seu contrato; eu posso registrar um pedido para a equipe explicar o seu caso.

## Pergunta: Quero cancelar a assinatura. Como faço?
## Resposta: Eu registro o pedido de cancelamento e a equipe retorna em até um dia útil com os próximos passos. As condições do cancelamento estão no seu contrato.

## Pergunta: Vou mudar de casa ou a conta vai mudar de titular. O que faço?
## Resposta: Avise-me: eu registro o pedido para a equipe, que orienta a troca de titularidade ou a transferência da assinatura para o novo endereço, conforme a distribuidora.

## Pergunta: Como assino o contrato?
## Resposta: São dois documentos, e os dois precisam da assinatura do titular. Pelo link: abra, leia até o fim, toque no campo de assinatura, assine com o dedo e conclua; depois faça o mesmo no link do outro documento. Pelo aplicativo B2W Energia: na tela Início, no cartão "Conclua sua adesão", toque em "Continuar" e em "Assinar contrato"; depois assine o segundo documento e toque em "Concluir". O passo a passo com imagens está em https://apps.b2wenergia.com.br/guiadousuario/assinantes/

## Pergunta: Por que preciso assinar uma procuração?
## Resposta: É para informar a concessionária sobre a sua adesão. A procuração autoriza a B2W a representar você na concessionária e precisa ser assinada para a adesão seguir para a ativação.

## Pergunta: Nunca entrei no aplicativo. Como faço o primeiro acesso?
## Resposta: A conta costuma já existir, com o e-mail informado no cadastro. No aplicativo, toque em "Entrar" e depois em "Esqueci minha senha", informe esse e-mail, digite o código que chega nele e crie a sua senha. O código vale por uma hora; confira também o spam. Para assinar o contrato não é preciso entrar no aplicativo: dá para assinar pelo link.

## Pergunta: Como acompanho meu consumo e minhas faturas?
## Resposta: Pelo app da B2W: https://apps.b2wenergia.com.br . Lá você vê as faturas de cada UC, o consumo mensal e a segunda via. Na primeira vez, crie sua conta com os dados do seu cadastro.
`
