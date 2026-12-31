import { ComboBox } from '@carbon/react';
import { useEffect, useMemo, useState } from 'react';

import { api } from '../api/client';
import type { components } from '../api/schema';
import { useView } from '../state/view';

type Gene = components['schemas']['Gene'];

const DEBOUNCE_MS = 150;

function label(gene: Gene | null | undefined): string {
  if (!gene) return '';
  return gene.gene_id ? `${gene.name} (${gene.gene_id})` : gene.name;
}

/** Find a gene by symbol or identifier and colour cells by it. */
interface GeneComboBoxProps {
  id: string;
  titleText: string;
  size?: 'sm' | 'md';
  /** The gene the field shows; without one it is cleared after each choice. */
  shown?: Gene | null;
  onChoose: (gene: Gene) => void;
  /** Told when the user empties the field. */
  onClear?: () => void;
}

/** Find a gene by symbol or identifier, with a 150 ms debounce. */
export function GeneComboBox({
  id,
  titleText,
  size = 'md',
  shown = null,
  onChoose,
  onClear,
}: GeneComboBoxProps) {
  const [query, setQuery] = useState('');
  const [genes, setGenes] = useState<Gene[]>([]);

  useEffect(() => {
    // Choosing an item writes its label into the field; that is not a search.
    if (query.trim() === '' || query === label(shown)) return;
    let current = true;
    const timer = window.setTimeout(async () => {
      const { data } = await api.GET('/api/genes', { params: { query: { query } } });
      if (current && data) setGenes(data.genes);
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, shown]);

  return (
    <ComboBox<Gene>
      id={id}
      titleText={titleText}
      size={size}
      placeholder="Symbol or identifier"
      items={query.trim() === '' ? [] : genes}
      itemToString={label}
      selectedItem={shown}
      shouldFilterItem={() => true}
      onInputChange={(text) => setQuery(text)}
      onChange={({ selectedItem }) => (selectedItem ? onChoose(selectedItem) : onClear?.())}
    />
  );
}

/** The gene that colours the map, or is about to; null for none. */
function currentGene(): string | null {
  const { loading, colourBy, colourKind } = useView.getState();
  if (loading !== null) return loading.gene ? loading.name : null;
  return colourKind === 'gene' ? colourBy : null;
}

/** Colour cells by a gene. The field shows the gene that colours them, wherever it was chosen. */
export function GeneSearch() {
  const { colourBy, colourKind, loading, pickGene, pickColumn } = useView();
  const [found, setFound] = useState<Gene | null>(null);
  // The field keeps a gene while it loads, rather than going blank.
  const current = loading ?? { name: colourBy, gene: colourKind === 'gene' };
  const name = current.gene ? current.name : null;
  const shown = useMemo(() => {
    if (name === null) return null;
    // Found here, it also has its identifier.
    return found?.name === name ? found : { name, gene_id: null };
  }, [name, found]);
  return (
    <GeneComboBox
      id="gene-search"
      size="sm"
      titleText="Gene"
      shown={shown}
      onChoose={(gene) => {
        setFound(gene);
        // Carbon reports a gene chosen elsewhere as chosen here too.
        if (currentGene() !== gene.name) void pickGene(gene.name);
      }}
      // An empty field says that no gene colours the map.
      onClear={() => currentGene() !== null && void pickColumn(null)}
    />
  );
}
