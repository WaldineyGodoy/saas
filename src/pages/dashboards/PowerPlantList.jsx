import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabase';
import { calcularCapacidade, ocupacaoDaGeracao, resumoCapacidadeMensal } from '../../lib/capacidade';
import { ucsOcupandoUsina, resumoReserva, textoReserva } from '../../lib/reservaUsina';
import OcupacaoMensalUsina from '../../components/OcupacaoMensalUsina';
import { useGeracaoMensal } from '../../hooks/useGeracaoMensal';
import { useBranding } from '../../contexts/BrandingContext';
import PowerPlantModal from '../../components/PowerPlantModal';
import KanbanConstrucaoUsinas from '../../components/KanbanConstrucaoUsinas';
import PlantClosingsHistoryModal from '../../components/PlantClosingsHistoryModal';
import { FileText, ArrowUpDown } from 'lucide-react';
import { ORDENACOES_USINA, ordenarUsinas, ordenacaoValida } from '../../lib/ordenacaoUsinas';
import {
    DndContext,
    PointerSensor,
    useSensor,
    useSensors,
    closestCorners,
    DragOverlay
} from '@dnd-kit/core';
import {
    SortableContext,
    verticalListSortingStrategy,
    useSortable
} from '@dnd-kit/sortable';
import { useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';

const KANBAN_STATUSES = [
    { status: 'prospectado', label: 'Prospectado', color: '#0e7490', bg: '#cffafe' },
    { status: 'pre_operacao', label: 'Pré-Operação', color: '#6d28d9', bg: '#ede9fe' },
    { status: 'em_conexao', label: 'Em Conexão', color: '#9a3412', bg: '#ffedd5' },
    { status: 'gerando', label: 'Gerando', color: '#166534', bg: '#dcfce7' },
    { status: 'manutencao', label: 'Manutenção', color: '#991b1b', bg: '#fee2e2' },
    { status: 'inativa', label: 'Inativa', color: '#64748b', bg: '#f1f5f9' },
    { status: 'cancelada', label: 'Cancelada', color: '#94a3b8', bg: '#f1f5f9' }
];

const getCommitmentStyle = (percentage) => {
    if (percentage < 30) return { 
        gradient: 'linear-gradient(90deg, #22c55e, #10b981)', 
        color: '#166534'
    };
    if (percentage < 60) return { 
        gradient: 'linear-gradient(90deg, #eab308, #f97316)', 
        color: '#854d0e'
    };
    if (percentage < 85) return { 
        gradient: 'linear-gradient(90deg, #f97316, #ef4444)', 
        color: '#9a3412'
    };
    return { 
        gradient: 'linear-gradient(90deg, #ef4444, #991b1b)', 
        color: '#7f1d1d'
    };
};


/** kWh livres pela regra única de capacidade (negativo = overbook); null sem geração estimada. */
const disponivelDaUsina = (plant) => {
    if (!(plant.geracao_estimada_kwh > 0)) return null;
    const ucsOcupando = ucsOcupandoUsina(plant.consumer_units, plant.ucs_destino_tt);
    return calcularCapacidade({ ucs: ucsOcupando, geracao: plant.geracao_estimada_kwh }).livre ?? null;
};

const CHAVE_ORDENACAO = 'usinas.ordenacao';

function KanbanCard({ plant, onClick, onClosingsClick, isOverlay }) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging
    } = useSortable({ id: plant.id, disabled: !!isOverlay });

    const statusConfig = KANBAN_STATUSES.find(s => s.status === plant.status) || KANBAN_STATUSES[0];
    const geracaoMensal = useGeracaoMensal(plant.id);

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.3 : 1,
        zIndex: isDragging ? 1000 : 1,
        position: 'relative',
        overflow: 'hidden',
        width: isOverlay ? '300px' : 'auto'
    };

    return (
        <div
            ref={setNodeRef}
            className="kanban-card"
            style={style}
            {...(!isOverlay ? attributes : {})}
            {...(!isOverlay ? listeners : {})}
            onClick={() => !isOverlay && onClick(plant)}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <div style={{
                    display: 'inline-block', padding: '0.2rem 0.6rem', borderRadius: '4px',
                    fontSize: '0.7rem', fontWeight: 'bold', textTransform: 'uppercase',
                    background: statusConfig.bg, color: statusConfig.color
                }}>
                    {plant.status?.replace('_', ' ')}
                </div>
                {plant.prioridade_vinculo != null && (
                    <span
                        title="Prioridade no vínculo automático de UCs (1 = primeira da fila)"
                        style={{ fontSize: '0.7rem', fontWeight: 700, color: '#1e3a8a', background: '#e0e7ff', padding: '0.2rem 0.5rem', borderRadius: '4px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                    >
                        Prioridade {plant.prioridade_vinculo}
                    </span>
                )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', alignItems: 'flex-start' }}>
                <span style={{ fontWeight: 'bold', fontSize: '1rem', color: 'var(--color-text-dark)', lineHeight: '1.2' }}>{plant.name}</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.75rem', color: 'var(--color-blue)', background: '#eff6ff', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>
                    {plant.concessionaria || 'Sem conc.'}
                </span>
                <span style={{ fontSize: '0.75rem', color: '#666', background: '#f3f4f6', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>
                    {plant.supplier?.name || 'Sem Fornecedor'}
                </span>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.8rem', marginBottom: '0.5rem' }}>
                <div style={{ background: 'var(--color-bg-light)', padding: '0.3rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', flex: 1 }}>
                    <div style={{ color: 'var(--color-text-light)', fontSize: '0.65rem' }}>Potência</div>
                    <div style={{ fontWeight: 'bold' }}>{plant.potencia_kwp} kWp</div>
                </div>
                <div style={{ background: 'var(--color-bg-light)', padding: '0.3rem 0.5rem', borderRadius: '4px', fontSize: '0.75rem', flex: 1 }}>
                    <div style={{ color: 'var(--color-text-light)', fontSize: '0.65rem' }}>Geração Est.</div>
                    <div style={{ fontWeight: 'bold', color: 'var(--color-success)' }}>{plant.geracao_estimada_kwh} kWh</div>
                </div>
            </div>

            {plant.geracao_estimada_kwh > 0 && (
                <div style={{ marginBottom: '0.8rem' }}>
                    {(() => {
                        // Regra unica de capacidade: ocupado = franquia das beneficiarias que
                        // ocupam (so desconectada/cancelada devolvem), e o consumo da UG sai da geracao.
                        // Entram as UCs em troca de titularidade com esta usina de destino.
                        const ucsOcupando = ucsOcupandoUsina(plant.consumer_units, plant.ucs_destino_tt);
                        const reserva = textoReserva(resumoReserva(ucsOcupando));
                        const cap = calcularCapacidade({ ucs: ucsOcupando, geracao: plant.geracao_estimada_kwh });
                        const { ocupado: totalComprometido, pct: pctBruto } = ocupacaoDaGeracao(cap);
                        const pct = Math.min(100, pctBruto);
                        const style = getCommitmentStyle(pct);
                        const livre = cap.livre ?? 0;
                        const kwh = (v) => `${Math.round(v).toLocaleString('pt-BR')} kWh`;
                        
                        return (
                            <>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.65rem', color: '#64748b', marginBottom: '0.2rem' }}>
                                    <span>Lotação / Franquia</span>
                                    <span style={{ fontWeight: 'bold', color: style.color }}>
                                        {Math.round(pct)}%
                                    </span>
                                </div>
                                <div style={{ height: '4px', background: '#e2e8f0', borderRadius: '2px', overflow: 'hidden' }}>
                                    <div style={{
                                        height: '100%',
                                        background: style.gradient,
                                        width: `${pct}%`,
                                        transition: 'all 0.5s ease'
                                    }} />
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.65rem', marginTop: '0.25rem' }}>
                                    <span style={{ color: style.color, fontWeight: 600 }} title={cap.autoconsumoUG > 0 ? `UG ${kwh(cap.autoconsumoUG)} + assinantes ${kwh(cap.comprometido)}` : undefined}>Ocupado: {kwh(totalComprometido)}</span>
                                    {livre < 0
                                        ? <span style={{ color: '#991b1b', fontWeight: 700 }} title="Franquias acima da geração estimada (overbook)">Excedente: {kwh(-livre)}</span>
                                        : <span style={{ color: '#166534', fontWeight: 600 }} >Disponível: {kwh(livre)}</span>}
                                </div>
                                {reserva && (
                                    <div style={{ fontSize: '0.65rem', marginTop: '0.2rem', color: '#6d28d9' }} title="Franquias de UCs que ainda vão entrar nesta usina, já contadas no ocupado.">
                                        {reserva}
                                    </div>
                                )}
                                <OcupacaoMensalUsina resumo={resumoCapacidadeMensal(plant, ucsOcupando, geracaoMensal)} compacto />
                            </>
                        );
                    })()}
                </div>
            )}

            <div style={{ fontSize: '0.8rem', color: 'var(--color-text-light)', display: 'flex', justifyContent: 'space-between', marginTop: '0.5rem' }}>
                <span>{plant.address?.cidade}/{plant.address?.uf}</span>
                <button
                    onClick={(e) => { e.stopPropagation(); onClosingsClick(plant); }}
                    style={{
                        background: 'none', border: 'none', color: '#3b82f6', fontSize: '0.8rem',
                        cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.2rem'
                    }}
                >
                    <FileText size={14} /> Fechamentos
                </button>
            </div>
        </div>
    );
}

function KanbanColumn({ status, label, color, plants, onCardClick, onClosingsClick }) {
    const { setNodeRef, isOver } = useDroppable({
        id: status,
    });

    return (
        <div
            ref={setNodeRef}
            className="kanban-column"
            style={{
                borderTop: `4px solid ${color}`,
                background: isOver ? '#e2e8f0' : '#f8fafc',
                transition: 'background 0.2s ease'
            }}
        >
            <div className="kanban-column-header" style={{ color: color }}>
                <span style={{ textTransform: 'uppercase', fontSize: '0.85rem', fontWeight: 'bold' }}>
                    {label}
                </span>
                <span style={{ fontSize: '0.8rem', background: color, color: 'white', padding: '0.1rem 0.5rem', borderRadius: '99px' }}>
                    {plants.length}
                </span>
            </div>
            <div className="kanban-column-content">
                <SortableContext
                    items={plants.map(p => p.id)}
                    strategy={verticalListSortingStrategy}
                >
                    {plants.map(plant => (
                        <KanbanCard
                            key={plant.id}
                            plant={plant}
                            onClick={onCardClick}
                            onClosingsClick={onClosingsClick}
                        />
                    ))}
                </SortableContext>
            </div>
        </div>
    );
}

export default function PowerPlantList() {
    const [usinas, setUsinas] = useState([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingUsina, setEditingUsina] = useState(null);
    // Aba em que o modal abre: o Kanban Construção leva direto ao cronograma (Planta).
    const [modalTab, setModalTab] = useState('geral');
    const [isClosingsModalOpen, setIsClosingsModalOpen] = useState(false);
    const [selectedUsinaForClosings, setSelectedUsinaForClosings] = useState(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [viewMode, setViewMode] = useState('kanban');
    const [activeId, setActiveId] = useState(null);
    const [ordenacao, setOrdenacao] = useState(() => {
        try { return ordenacaoValida(localStorage.getItem(CHAVE_ORDENACAO)); } catch { return ordenacaoValida(null); }
    });
    const mudarOrdenacao = (id) => {
        setOrdenacao(id);
        try { localStorage.setItem(CHAVE_ORDENACAO, id); } catch { /* sem armazenamento: vale só nesta visita */ }
    };

    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: {
                distance: 8,
            },
        })
    );

    const usinasFiltradas = usinas.filter(u => {
        if (!searchTerm) return true;
        const lower = searchTerm.toLowerCase();
        return (
            u.name?.toLowerCase().includes(lower) ||
            u.concessionaria?.toLowerCase().includes(lower) ||
            u.supplier?.name?.toLowerCase().includes(lower) ||
            u.status?.toLowerCase().includes(lower) ||
            u.address?.cidade?.toLowerCase().includes(lower)
        );
    });
    const filteredUsinas = ordenarUsinas(usinasFiltradas, ordenacao, { disponivel: disponivelDaUsina });

    useEffect(() => {
        fetchUsinas();
    }, []);

    const fetchUsinas = async () => {
        setLoading(true);
        try {
            const { data, error } = await supabase
                .from('usinas')
                .select(`
                    *,
                    supplier:supplier_id (name),
                    consumer_units!consumer_units_usina_id_fkey (*),
                    ucs_destino_tt:consumer_units!consumer_units_usina_destino_id_fkey (*)
                `)
                .order('created_at', { ascending: false });

            if (error) throw error;
            setUsinas(data || []);
        } catch (error) {
            console.error('Erro usinas', error);
        } finally {
            setLoading(false);
        }
    };

    const handleSave = () => {
        fetchUsinas();
        setIsModalOpen(false);
    };

    const handleDelete = (id) => {
        setUsinas(usinas.filter(u => u.id !== id));
        setIsModalOpen(false);
    };

    const handleDragStart = (event) => {
        setActiveId(event.active.id);
    };

    const handleDragEnd = async (event) => {
        const { active, over } = event;
        setActiveId(null);
        if (!over) return;

        const activeId = active.id;
        const overId = over.id;

        let newStatus = overId;
        const isTargetStatus = KANBAN_STATUSES.some(s => s.status === overId);

        if (!isTargetStatus) {
            const targetPlant = usinas.find(p => p.id === overId);
            newStatus = targetPlant?.status;
        }

        if (!newStatus) return;

        const plantToUpdate = usinas.find(p => p.id === activeId);
        if (plantToUpdate && plantToUpdate.status !== newStatus) {
            setUsinas(prev => prev.map(p =>
                p.id === activeId ? { ...p, status: newStatus } : p
            ));

            try {
                const { error } = await supabase
                    .from('usinas')
                    .update({ status: newStatus })
                    .eq('id', activeId);

                if (error) throw error;
            } catch (error) {
                console.error('Error updating status:', error);
                fetchUsinas();
            }
        }
    };

    const getStatusStyle = (status) => {
        const config = KANBAN_STATUSES.find(s => s.status === status) || { bg: '#f1f5f9', color: '#64748b' };
        return { bg: config.bg, color: config.color };
    };

    return (
        <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
                <h2>Usinas Geradoras</h2>
                <button
                    onClick={() => { setEditingUsina(null); setModalTab('geral'); setIsModalOpen(true); }}
                    className="btn btn-primary"
                >
                    + Nova Usina
                </button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
                <div style={{ display: 'flex', gap: '1rem', flex: 1, alignItems: 'center' }}>
                    <input
                        placeholder="Buscar por Nome, Fornecedor, Concessionária ou Status..."
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        className="input"
                        style={{ maxWidth: '400px' }}
                    />
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', color: 'var(--color-text-medium)', whiteSpace: 'nowrap' }}>
                        <ArrowUpDown size={15} aria-hidden="true" />
                        <span>Ordenar por</span>
                        <select
                            value={ordenacao}
                            onChange={e => mudarOrdenacao(e.target.value)}
                            className="input"
                            style={{ width: 'auto', padding: '0.45rem 0.6rem' }}
                        >
                            {ORDENACOES_USINA.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                        </select>
                    </label>
                    <div className="btn-group" style={{ display: 'flex', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
                        <button
                            onClick={() => setViewMode('list')}
                            className={`btn ${viewMode === 'list' ? 'btn-primary' : 'btn-secondary'}`}
                            style={{ borderRadius: 0, border: 'none' }}
                        >
                            Lista
                        </button>
                        <button
                            onClick={() => setViewMode('kanban')}
                            className={`btn ${viewMode === 'kanban' ? 'btn-primary' : 'btn-secondary'}`}
                            style={{ borderRadius: 0, border: 'none' }}
                        >
                            Operação
                        </button>
                        <button
                            onClick={() => setViewMode('construcao')}
                            className={`btn ${viewMode === 'construcao' ? 'btn-primary' : 'btn-secondary'}`}
                            style={{ borderRadius: 0, border: 'none' }}
                        >
                            Construção
                        </button>
                    </div>
                </div>
            </div>

            {loading ? <p>Carregando...</p> : (
                <>
                    {viewMode === 'list' ? (
                        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                            <div className="table-container">
                                {filteredUsinas.length === 0 ? (
                                    <p style={{ padding: '2rem', textAlign: 'center', color: 'var(--color-text-light)' }}>Nenhuma usina cadastrada.</p>
                                ) : (
                                    <table className="table">
                                        <thead>
                                            <tr>
                                                <th style={{ width: '1%', whiteSpace: 'nowrap' }}>Prioridade</th>
                                                <th>Nome / Concessionária</th>
                                                <th>Fornecedor</th>
                                                <th>Cidade</th>
                                                <th>Geração / Potência</th>
                                                <th>Status</th>
                                                <th>Ações</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filteredUsinas.map(u => {
                                                const statusStyle = getStatusStyle(u.status);
                                                return (
                                                    <tr key={u.id}>
                                                        <td style={{ textAlign: 'center', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: u.prioridade_vinculo != null ? '#1e3a8a' : 'var(--color-text-light)' }} title={u.prioridade_vinculo != null ? 'Prioridade no vínculo automático de UCs' : 'Sem prioridade: fora do vínculo automático'}>
                                                            {u.prioridade_vinculo ?? '—'}
                                                        </td>
                                                        <td style={{ fontWeight: 'bold' }}>
                                                            <div>{u.name}</div>
                                                            <div style={{ fontSize: '0.85rem', color: 'var(--color-blue)', fontWeight: 'normal', marginTop: '4px' }}>
                                                                {u.concessionaria || '-'}
                                                            </div>
                                                        </td>
                                                        <td>{u.supplier?.name || '-'}</td>
                                                        <td>{u.address?.cidade}/{u.address?.uf}</td>
                                                        <td>
                                                            <div style={{ fontWeight: 'bold', color: 'var(--color-success)', fontSize: '1.05rem' }}>
                                                                {u.geracao_estimada_kwh ? `${u.geracao_estimada_kwh} kWh/mês` : '-'}
                                                            </div>
                                                            <div style={{ fontSize: '0.8rem', color: 'var(--color-text-medium)' }}>
                                                                Potência: {u.potencia_kwp} kWp
                                                            </div>
                                                        </td>
                                                        <td>
                                                            <span style={{
                                                                padding: '0.3rem 0.8rem', borderRadius: '99px', fontSize: '0.75rem', fontWeight: 'bold',
                                                                background: statusStyle.bg, color: statusStyle.color, textTransform: 'uppercase'
                                                            }}>
                                                                {u.status?.replace('_', ' ')}
                                                            </span>
                                                        </td>
                                                        <td>
                                                            <button
                                                                onClick={() => { setEditingUsina(u); setModalTab('geral'); setIsModalOpen(true); }}
                                                                className="btn btn-secondary"
                                                                style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem', marginRight: '0.5rem' }}
                                                            >
                                                                Editar
                                                            </button>
                                                            <button
                                                                onClick={() => { setSelectedUsinaForClosings(u); setIsClosingsModalOpen(true); }}
                                                                className="btn btn-secondary"
                                                                style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem', background: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd' }}
                                                            >
                                                                <FileText size={14} />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                )}
                            </div>
                        </div>
                    ) : viewMode === 'construcao' ? (
                        <KanbanConstrucaoUsinas
                            usinas={filteredUsinas}
                            onCardClick={(u) => { setEditingUsina(u); setModalTab('endereco'); setIsModalOpen(true); }}
                        />
                    ) : (
                        <DndContext
                            sensors={sensors}
                            collisionDetection={closestCorners}
                            onDragStart={handleDragStart}
                            onDragEnd={handleDragEnd}
                            onDragCancel={() => setActiveId(null)}
                        >
                            <div className="kanban-box">
                                <div className="kanban-board">
                                    {KANBAN_STATUSES.map(({ status, label, color }) => {
                                        const usinasInStatus = filteredUsinas.filter(u => u.status === status);
                                        return (
                                            <KanbanColumn
                                                key={status}
                                                status={status}
                                                label={label}
                                                color={color}
                                                plants={usinasInStatus}
                                                onCardClick={(u) => { setEditingUsina(u); setModalTab('geral'); setIsModalOpen(true); }}
                                                onClosingsClick={(u) => { setSelectedUsinaForClosings(u); setIsClosingsModalOpen(true); }}
                                            />
                                        );
                                    })}
                                </div>
                            </div>
                            <DragOverlay adjustScale={true}>
                                {activeId ? (
                                    <KanbanCard
                                        plant={usinas.find(p => p.id === activeId)}
                                        isOverlay={true}
                                    />
                                ) : null}
                            </DragOverlay>
                        </DndContext>
                    )}
                </>
            )}

            {isModalOpen && (
                <PowerPlantModal
                    usina={editingUsina}
                    initialTab={modalTab}
                    onClose={() => setIsModalOpen(false)}
                    onSave={handleSave}
                    onDelete={handleDelete}
                />
            )}

            {isClosingsModalOpen && (
                <PlantClosingsHistoryModal
                    usina={selectedUsinaForClosings}
                    onClose={() => setIsClosingsModalOpen(false)}
                />
            )}
        </div>
    );
}
