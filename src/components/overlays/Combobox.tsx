/**
 * Combobox: type to filter, arrow keys to move, Enter to pick. The same list renders inline inside a
 * dialog as a command palette, where picking an item runs it instead of storing a value.
 */
import { useId, useRef, type ReactNode } from 'react';
import { Autocomplete } from '@base-ui/react/autocomplete';
import { Combobox as BaseCombobox } from '@base-ui/react/combobox';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { Check, MagnifyingGlass } from '../../icons';
import { COLLISION_PADDING_PX, fieldSideOffset } from './popupGeometry';

export interface ComboboxOption {
  value: string;
  label: string;
}

interface ComboboxProps {
  options: ComboboxOption[];
  value: ComboboxOption | null;
  onValueChange: (value: ComboboxOption | null) => void;
  placeholder: string;
  emptyText: string;
  'aria-label'?: string;
  id?: string;
  /** Submits the picked option's value under this name in a native form. */
  name?: string;
  disabled?: boolean;
  className?: string;
}

/** The options left after filtering, inside the Root's context. */
function OptionItems() {
  return BaseCombobox.useFilteredItems<ComboboxOption>().map((option) => (
    <BaseCombobox.Item key={option.value} value={option} className="ov-item">
      <span className="ov-item-check">
        <BaseCombobox.ItemIndicator><Check size={16} weight="bold" /></BaseCombobox.ItemIndicator>
      </span>
      <span className="ov-item-label">{option.label}</span>
    </BaseCombobox.Item>
  ));
}

// Callers often rebuild options each render; match by value, not object identity.
const sameOption = (a: ComboboxOption, b: ComboboxOption) => a.value === b.value;

export function Combobox({ options, value, onValueChange, placeholder, emptyText, id, name, disabled, className = '', ...rest }: ComboboxProps) {
  const groupRef = useRef<HTMLDivElement>(null);
  return (
    <BaseCombobox.Root
      items={options}
      value={value}
      onValueChange={onValueChange}
      isItemEqualToValue={sameOption}
      name={name}
      disabled={disabled}
      autoHighlight
    >
      <BaseCombobox.InputGroup ref={groupRef} className={`ov-field ${className}`.trim()}>
        <BaseCombobox.Input className="ov-field-input" id={id} placeholder={placeholder} aria-label={rest['aria-label']} />
      </BaseCombobox.InputGroup>
      <BaseCombobox.Portal>
        <BaseCombobox.Positioner
          className="ov-positioner"
          sideOffset={(data) => fieldSideOffset(data, groupRef.current)}
          collisionPadding={COLLISION_PADDING_PX}
          /* Flip above the field when the list does not fit below, instead of shrinking to a sliver at the viewport edge. */
          collisionAvoidance={{ side: 'flip' }}
        >
          <BaseCombobox.Popup className="ov-popup" data-list="" data-anchor-width="">
            <BaseCombobox.Empty className="ov-empty">{emptyText}</BaseCombobox.Empty>
            <BaseCombobox.List className="ov-list">
              <OptionItems />
            </BaseCombobox.List>
          </BaseCombobox.Popup>
        </BaseCombobox.Positioner>
      </BaseCombobox.Portal>
    </BaseCombobox.Root>
  );
}

export interface Command {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Trailing hint such as a keyboard shortcut; hidden on touch screens. */
  hint?: string;
  /** Section heading the command is listed under; commands without one come first, unlabeled. */
  group?: string;
  /** Danger tints the row like a destructive menu item. */
  tone?: 'default' | 'danger';
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: Command[];
  placeholder: string;
  emptyText: string;
  /** Accessible name of the dialog. */
  label: string;
}

interface CommandGroup {
  value: string;
  items: Command[];
}

/** Groups in first-seen order, so the caller's command order decides the section order. */
function groupCommands(commands: Command[]): CommandGroup[] {
  const groups = new Map<string, Command[]>();
  for (const command of commands) {
    const key = command.group ?? '';
    groups.set(key, [...(groups.get(key) ?? []), command]);
  }
  return [...groups].map(([value, items]) => ({ value, items }));
}

/** The filtered groups, each with a heading; an ungrouped section keeps its label slot hidden. */
function CommandList({ onPick }: { onPick: (command: Command) => void }) {
  const groups = Autocomplete.useFilteredItems<CommandGroup>();
  return (
    <Autocomplete.List className="ov-list">
      {groups.map((group) => (
        <Autocomplete.Group key={group.value} items={group.items} className="ov-group">
          <Autocomplete.GroupLabel className="ov-group-label" hidden={!group.value}>{group.value}</Autocomplete.GroupLabel>
          {group.items.map((command) => (
            <Autocomplete.Item key={command.id} value={command} className="ov-item" data-tone={command.tone ?? 'default'} onClick={() => onPick(command)}>
              {command.icon}
              <span className="ov-item-label">{command.label}</span>
              {command.hint ? <span className="ov-item-hint">{command.hint}</span> : null}
            </Autocomplete.Item>
          ))}
        </Autocomplete.Group>
      ))}
    </Autocomplete.List>
  );
}

/**
 * Opens instantly with no scale: a palette is a frequent, keyboard-first action. The first result is always
 * highlighted, so Enter runs it straight away. Picking a command closes the palette first, then runs it, so
 * focus returns before the command moves it elsewhere.
 */
export function CommandPalette({ open, onOpenChange, commands, placeholder, emptyText, label }: CommandPaletteProps) {
  const hintId = useId();
  const pick = (command: Command) => {
    onOpenChange(false);
    command.run();
  };
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="ov-backdrop" />
        <BaseDialog.Viewport className="ov-palette-viewport">
          <BaseDialog.Popup className="ov-dialog-card ov-palette squircle-lg" aria-label={label}>
            <Autocomplete.Root items={groupCommands(commands)} itemToStringValue={(command: Command) => command.label} inline open autoHighlight="always">
              <div className="ov-palette-search">
                <MagnifyingGlass size={20} aria-hidden="true" />
                <Autocomplete.Input className="ov-field-input" placeholder={placeholder} aria-label={placeholder} aria-describedby={hintId} />
              </div>
              <span id={hintId} hidden>Use arrow keys to move and Enter to run.</span>
              <div className="ov-palette-list">
                <Autocomplete.Empty className="ov-empty">{emptyText}</Autocomplete.Empty>
                <CommandList onPick={pick} />
              </div>
            </Autocomplete.Root>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
