import { Alert, Platform } from 'react-native';

/**
 * Avisos e confirmações que funcionam também no webapp.
 *
 * `Alert.alert` do react-native-web não faz nada: no apps.b2wenergia.com.br
 * os botões "Sair" e "Excluir conta" ficavam mudos. Na web vale o diálogo do
 * navegador; no app nativo, o Alert de sempre.
 */
export function avisar(titulo: string, mensagem?: string) {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.alert(mensagem ? `${titulo}\n\n${mensagem}` : titulo);
    return;
  }
  Alert.alert(titulo, mensagem);
}

/** `recusa`: troque quando a própria ação é cancelar algo, para não haver dois "Cancelar". */
export function confirmar(titulo: string, mensagem: string, acao: string, aoConfirmar: () => void, recusa = 'Cancelar') {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${titulo}\n\n${mensagem}`)) aoConfirmar();
    return;
  }
  Alert.alert(titulo, mensagem, [
    { text: recusa, style: 'cancel' },
    { text: acao, style: 'destructive', onPress: aoConfirmar },
  ]);
}

/** Pergunta neutra (sem o vermelho de ação destrutiva), com "Agora não". */
export function perguntar(titulo: string, mensagem: string, acao: string, aoAceitar: () => void, aoRecusar?: () => void) {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return;
    if (window.confirm(`${titulo}\n\n${mensagem}`)) aoAceitar();
    else aoRecusar?.();
    return;
  }
  Alert.alert(titulo, mensagem, [
    { text: 'Agora não', style: 'cancel', onPress: aoRecusar },
    { text: acao, onPress: aoAceitar },
  ]);
}
