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
export function GeneSearch() {
  const { colourBy, colourKind, setGene } = useView();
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

  const selected = colourKind === 'gene' && chosen?.name === colourBy ? chosen : null;
  return (
    <ComboBox<Gene>
      id="gene-search"
      titleText="Colour by gene"
      placeholder="Symbol or identifier"
      items={query.trim() === '' ? [] : genes}
      itemToString={label}
      selectedItem={selected}
      shouldFilterItem={() => true}
      onInputChange={(text) => setQuery(text)}
      onChange={({ selectedItem }) => {
        setChosen(selectedItem ?? null);
        if (selectedItem) void setGene(selectedItem.name);
      }}
    />
  );
}
