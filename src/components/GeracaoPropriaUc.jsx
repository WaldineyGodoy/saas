import React from 'react';
import { AlertCircle } from 'lucide-react';

/** Marcação "geração própria no imóvel", ao lado da Cobrança ao assinante. */
export default function GeracaoPropriaUc({ ligada, alterado, onChange }) {
    return (
        <div className="cu-cobranca">
            <div className="cu-cobranca__linha">
                <div className="cu-cobranca__texto">
                    <span id="cu-geracao-propria-titulo" className="cu-cobranca__titulo">Geração própria no imóvel</span>
                    <span className="cu-cobranca__desc">
                        {ligada
                            ? 'O assinante tem usina própria nesta UC. Essa energia não é cobrada.'
                            : 'Ligue se o assinante tem usina própria instalada nesta UC.'}
                    </span>
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-checked={ligada}
                    aria-labelledby="cu-geracao-propria-titulo"
                    className="cu-cobranca__switch cu-cobranca__switch--neutro"
                    onClick={() => onChange(!ligada)}
                >
                    <span className="cu-cobranca__trilho" aria-hidden="true"><span className="cu-cobranca__botao" /></span>
                    <span className="cu-cobranca__estado">{ligada ? 'Sim' : 'Não'}</span>
                </button>
            </div>
            {ligada && (
                <ul className="cu-cobranca__efeitos">
                    <li>A conta é lida em duas partes: energia da usina própria e energia da nossa usina.</li>
                    <li>Só a energia da nossa usina entra na cobrança com desconto.</li>
                    <li>O Fio B que a concessionária cobra sobre a geração própria é repassado sem desconto.</li>
                </ul>
            )}
            {alterado && (
                <p className="cu-cobranca__pendente" role="status">
                    <AlertCircle size={14} aria-hidden="true" /> Alteração pendente: clique em Salvar Unidade para aplicar.
                </p>
            )}
        </div>
    );
}
