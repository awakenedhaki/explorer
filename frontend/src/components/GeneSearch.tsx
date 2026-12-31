import { ComboBox } from '@carbon/react';
import { useEffect, useState } from 'react';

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
  /** Keep showing the chosen gene; false clears the field after each choice. */
  keepChoice: boolean;
  /** Whether the shown choice is still current. */
  isCurrent?: (gene: Gene) => boolean;
  onChoose: (gene: Gene) => void;
}

/** Find a gene by symbol or identifier, with a 150 ms debounce. */
export function GeneComboBox({
  id,
  titleText,
  size = 'md',
  keepChoice,
  isCurrent,
  onChoose,
}: GeneComboBoxProps) {
  const [query, setQuery] = useState('');
  const [genes, setGenes] = useState<Gene[]>([]);
  const [chosen, setChosen] = useState<Gene | null>(null);

  useEffect(() => {
    // Choosing an item writes its label into the field; that is not a search.
    if (query.trim() === '' || query === label(chosen)) return;
    let current = true;
    const timer = window.setTimeout(async () => {
      const { data } = await api.GET('/api/genes', { params: { query: { query } } });
      if (current && data) setGenes(data.genes);
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, chosen]);

  const selected = keepChoice && chosen && (isCurrent?.(chosen) ?? true) ? chosen : null;
  return (
    <ComboBox<Gene>
      id={id}
      titleText={titleText}
      size={size}
      placeholder="Symbol or identifier"
      items={query.trim() === '' ? [] : genes}
      itemToString={label}
      selectedItem={selected}
      shouldFilterItem={() => true}
      onInputChange={(text) => setQuery(text)}
      onChange={({ selectedItem }) => {
        setChosen(keepChoice ? (selectedItem ?? null) : null);
        if (selectedItem) onChoose(selectedItem);
      }}
    />
  );
}

/** Colour cells by a gene. */
export function GeneSearch() {
  const { colourBy, colourKind, loading, pickGene } = useView();
  // The field keeps a gene while it loads, rather than going blank.
  const current = loading ?? { name: colourBy, gene: colourKind === 'gene' };
  return (
    <GeneComboBox
      id="gene-search"
      size="sm"
      titleText="Gene"
      keepChoice
      isCurrent={(gene) => current.gene && gene.name === current.name}
      onChoose={(gene) => void pickGene(gene.name)}
    />
  );
}
