import { render, within, configure, type RenderResult } from '@testing-library/react';
import { describe, it, expect, afterEach } from 'vitest';
import { Button } from '../../../components/common/Button';
import { Container } from '../../../components/common/Container';
import { GlassCard } from '../../../components/common/GlassCard';
import { PressableCard } from '../../../components/common/PressableCard';
import { SegmentedToggle } from '../../../components/common/SegmentedToggle';
import { SearchInput } from '../../../components/common/SearchInput';
import { IconButton } from '../../../components/common/IconButton';
import { BackButton } from '../../../components/common/BackButton';
import { SectionHeader } from '../../../components/common/SectionHeader';
import { Collapsible, CollapsibleRoot } from '../../../components/navigation/Collapsible';
import { Plus } from '../../../icons';
import { UI } from '../../../components/common/uiRegistry';

const noop = () => {};

const CASES: [string, string, () => React.ReactElement][] = [
  ['Button', UI.button, () => <Button>go</Button>],
  ['Container', UI.container, () => <Container>x</Container>],
  ['PressableCard', UI.pressableCard, () => <PressableCard onClick={noop}>go</PressableCard>],
  ['GlassCard', UI.glassCard, () => <GlassCard>x</GlassCard>],
  ['SearchInput', UI.searchInput, () => <SearchInput value="" onChange={noop} />],
  ['IconButton', UI.iconButton, () => <IconButton icon={<Plus size={20} />} label="add" onClick={noop} />],
  ['BackButton', UI.backButton, () => <BackButton onClick={noop} />],
  ['SectionHeader', UI.sectionHeader, () => <SectionHeader>Title</SectionHeader>],
  ['Collapsible', UI.accordion, () => <CollapsibleRoot open><Collapsible>body</Collapsible></CollapsibleRoot>],
  ['SegmentedToggle', UI.segmentedToggle, () => (
    <SegmentedToggle options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} value="a" onChange={noop} />
  )],
];

/** Query by an arbitrary attribute through Testing Library's test-id hook instead of CSS selectors. */
const byAttr = (view: RenderResult, attr: string, matcher: string | RegExp) => {
  configure({ testIdAttribute: attr });
  return within(view.container).queryAllByTestId(matcher);
};

describe('shared components stamp their identity (data-ui)', () => {
  afterEach(() => configure({ testIdAttribute: 'data-testid' }));

  it.each(CASES)('%s root carries data-ui="%s"', (_name, ui, make) => {
    expect(byAttr(render(make()), 'data-ui', ui).length).toBeGreaterThan(0);
  });

  it('flags a GlassCard used as a control as a raw control', () => {
    const flagged = byAttr(render(<GlassCard as="button" onClick={noop}>go</GlassCard>), 'data-ui-raw-control', 'true');
    expect(flagged.map((el) => el.getAttribute('data-ui'))).toContain('glass-card');
  });

  it('does not flag a plain GlassCard surface', () => {
    expect(byAttr(render(<GlassCard>x</GlassCard>), 'data-ui-raw-control', /.*/)).toHaveLength(0);
  });

  it('does not flag a shared component that renders a GlassCard root', () => {
    const view = render(
      <SegmentedToggle options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} value="a" onChange={noop} />,
    );
    expect(byAttr(view, 'data-ui-raw-control', /.*/)).toHaveLength(0);
  });
});
