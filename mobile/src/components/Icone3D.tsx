import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, Image, View, type ImageSourcePropType } from 'react-native';

/**
 * Ícones 3D animados da Tela Inicial (dono, 08/12/2026). Cada ícone é uma
 * folha de quadros (8 x 4, 192 px por quadro) renderizada com three.js a
 * partir de mobile/design/icones3d/render.html. Aqui só se troca o quadro
 * visível: leve, igual no iOS, no Android e no webapp.
 */
export const QUADROS_3D = 32;
const COLS = 8;
const LINHAS = 4;

export const ICONES_3D = {
  energia: require('../../assets/icones3d/energia.png'),
  home: require('../../assets/icones3d/home.png'),
  usinas: require('../../assets/icones3d/usinas.png'),
  eletroposto: require('../../assets/icones3d/eletroposto.png'),
  drive: require('../../assets/icones3d/drive.png'),
  // Telas Usinas, Energia e Home Connect (10/12/2026).
  assinante: require('../../assets/icones3d/assinante.png'),
  parceiro: require('../../assets/icones3d/parceiro.png'),
  equipe: require('../../assets/icones3d/equipe.png'),
  dinheiro: require('../../assets/icones3d/dinheiro.png'),
  banco: require('../../assets/icones3d/banco.png'),
  relogio: require('../../assets/icones3d/relogio.png'),
  cofrinho: require('../../assets/icones3d/cofrinho.png'),
  raio: require('../../assets/icones3d/raio.png'),
} satisfies Record<string, ImageSourcePropType>;
export type Icone3DNome = keyof typeof ICONES_3D;

/**
 * Relógio único para todos os ícones da tela: avança ~20 quadros por segundo
 * enquanto a tela está em foco. Com "reduzir movimento" ligado, fica parado.
 */
export function useQuadro3D(fps = 20) {
  const [quadro, setQuadro] = useState(0);
  const [reduzir, setReduzir] = useState(false);
  useEffect(() => {
    let vivo = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => vivo && setReduzir(v)).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduzir);
    return () => { vivo = false; sub.remove(); };
  }, []);
  useFocusEffect(useCallback(() => {
    if (reduzir) { setQuadro(0); return undefined; }
    const id = setInterval(() => setQuadro((q) => (q + 1) % QUADROS_3D), 1000 / fps);
    return () => clearInterval(id);
  }, [fps, reduzir]));
  return quadro;
}

export function Icone3D({ nome, quadro, tamanho = 64 }: { nome: Icone3DNome; quadro: number; tamanho?: number }) {
  const q = quadro % QUADROS_3D;
  return (
    <View style={{ width: tamanho, height: tamanho, overflow: 'hidden' }} accessible={false} importantForAccessibility="no-hide-descendants">
      <Image
        source={ICONES_3D[nome]}
        fadeDuration={0}
        style={{
          position: 'absolute',
          width: tamanho * COLS,
          height: tamanho * LINHAS,
          left: -(q % COLS) * tamanho,
          top: -Math.floor(q / COLS) * tamanho,
        }}
      />
    </View>
  );
}

/**
 * Relógio compartilhado para ícones soltos (cards de métrica, atalhos): um
 * único setInterval para todos os que estão na tela em foco, em vez de um por
 * ícone. Só o próprio ícone re-renderiza a cada quadro.
 */
let quadroGlobal = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let reduzirGlobal = false;
const ouvintes = new Set<(q: number) => void>();
AccessibilityInfo.isReduceMotionEnabled().then((v) => { reduzirGlobal = v; }).catch(() => {});
AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => { reduzirGlobal = v; });

function assinar(fn: (q: number) => void) {
  ouvintes.add(fn);
  if (!timer) {
    timer = setInterval(() => {
      if (reduzirGlobal) return;
      quadroGlobal = (quadroGlobal + 1) % QUADROS_3D;
      ouvintes.forEach((f) => f(quadroGlobal));
    }, 50);
  }
  return () => {
    ouvintes.delete(fn);
    if (!ouvintes.size && timer) { clearInterval(timer); timer = null; }
  };
}

/** Ícone 3D animado que se cuida sozinho (pausa fora de foco). */
export function Icone3DAnimado({ nome, tamanho = 28 }: { nome: Icone3DNome; tamanho?: number }) {
  const [quadro, setQuadro] = useState(quadroGlobal);
  useFocusEffect(useCallback(() => assinar(setQuadro), []));
  return <Icone3D nome={nome} quadro={quadro} tamanho={tamanho} />;
}

/** Ícones do Material que têm versão 3D nas métricas. */
export const ICONE_3D_DA_METRICA: Partial<Record<string, Icone3DNome>> = {
  'solar-power': 'usinas',
  payments: 'dinheiro',
  'account-balance': 'banco',
  schedule: 'relogio',
  bolt: 'raio',
  savings: 'cofrinho',
  groups: 'equipe',
};
