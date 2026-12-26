import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { effects, springs, useReducedMotionSetting } from '../animations/motion';
import { Button } from '../components/common/Button';
import { IconButton } from '../components/common/IconButton';
import { TextField } from '../components/common/TextField';
import { FilterChipGroup } from '../components/forms/FilterChipGroup';
import { Collapsible, CollapsibleRoot } from '../components/navigation/Collapsible';
import {
  DEFAULT_FAMILY,
  addFamilyMember,
  exactAverageEaterRatings,
  familyList,
  formatDisplayRating,
  lookupEaterRating,
  readAddedFamily,
  removeFamilyMember,
  type EaterRatingValue,
  type EaterRatings,
} from '../domain/family';
import { RATING_DEFINITIONS } from '../domain/types';
import { CaretDown, Plus, X } from '../icons';

export interface WhoAtePickerProps {
  value: string[];
  onChange: (names: string[]) => void;
  ratings?: EaterRatings;
  onRatingsChange?: (ratings: EaterRatings) => void;
  overallRating?: number | null;
  disabled?: boolean;
}

/** Family chips on one line (Select all in the header so all four core names fit without scrolling). */
export function WhoAtePicker({
  value,
  onChange,
  ratings,
  onRatingsChange,
  overallRating = null,
  disabled,
}: WhoAtePickerProps) {
  const reduceMotion = useReducedMotionSetting();
  const [added, setAdded] = useState(readAddedFamily);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [subRatingsOpen, setSubRatingsOpen] = useState(false);

  const family = familyList(added);
  // Match names regardless of case, so "diana" is the Diana chip and not a second one.
  const canon = (n: string) => family.find((f) => f.toLowerCase() === n.toLowerCase()) ?? n;
  const picked = value.map(canon);
  const familySet = new Set(family);
  const pickedSet = new Set(picked);
  // A historical name on an edited dish stays a chip while picked so it can be unpicked.
  const oneOffs = picked.filter((n) => !familySet.has(n));
  const coreFamily = DEFAULT_FAMILY as readonly string[];
  const coreSet = new Set(coreFamily);
  const allCorePicked = coreFamily.every((n) => pickedSet.has(n));
  const options = [...family, ...oneOffs].map((n) => ({ value: n, label: n }));
  // Eaters are saved comma-separated with optional :N ratings, so a name cannot hold a comma or colon.
  const trimmed = draft.replace(/[,:]/g, ' ').trim();
  const ratedCount = picked.reduce((n, p) => n + (lookupEaterRating(p, ratings) !== null ? 1 : 0), 0);
  const canShowSubRatings = Boolean(onRatingsChange && picked.length > 0);
  const showSubRatings = canShowSubRatings && subRatingsOpen;
  const liveAverage = ratedCount > 0 ? exactAverageEaterRatings(picked, ratings, overallRating) : null;

  useEffect(() => {
    if (picked.length === 0) setSubRatingsOpen(false);
  }, [picked.length]);

  function toggleAll() {
    if (allCorePicked) {
      onChange(picked.filter((n) => !coreSet.has(n)));
      return;
    }
    const merged = [...coreFamily, ...picked.filter((n) => !coreSet.has(n))];
    onChange(merged);
  }

  function closeAdd() {
    setAdding(false);
    setDraft('');
  }

  function commitName() {
    if (!trimmed) return;
    const name = picked.find((n) => n.toLowerCase() === trimmed.toLowerCase()) ?? canon(trimmed);
    const isCore = coreFamily.some((n) => n.toLowerCase() === name.toLowerCase());
    if (!isCore) setAdded(addFamilyMember(name));
    if (!picked.includes(name)) onChange([...picked, name]);
    closeAdd();
  }

  function handleRemoveGuest(guest: string) {
    setAdded(removeFamilyMember(guest));
    onChange(picked.filter((n) => n.toLowerCase() !== guest.toLowerCase()));
  }

  function togglePersonRating(person: string, score: EaterRatingValue) {
    if (!onRatingsChange) return;
    const next: EaterRatings = {};
    const targetKey = person.trim().toLowerCase();
    for (const [entryName, entryRating] of Object.entries(ratings ?? {})) {
      if (entryName.trim().toLowerCase() !== targetKey) {
        next[entryName] = entryRating;
      }
    }
    const current = lookupEaterRating(person, ratings);
    if (current !== score) {
      next[person] = score;
    }
    onRatingsChange(next);
  }

  return (
    <div className="dl-who-ate">
      <div className="dl-who-ate-head">
        <p className="dl-who-ate-label" aria-hidden="true">
          Who ate this
        </p>
        <Button
          variant="ghost"
          size="sm"
          className="dl-who-ate-all"
          disabled={disabled}
          onClick={toggleAll}
        >
          {allCorePicked ? 'Clear all' : 'Select all'}
        </Button>
      </div>
      <div className="dl-who-ate-row">
        <FilterChipGroup
          label="Who ate this"
          className="dl-chip-row dl-who-ate-chips"
          multiple
          options={options}
          value={picked}
          onValueChange={onChange}
          disabled={disabled}
        />
        <IconButton
          icon={<Plus />}
          iconRotation={adding ? 45 : 0}
          label={adding ? 'Close add person' : 'Add someone'}
          variant="tinted"
          size="sm"
          aria-expanded={adding}
          disabled={disabled}
          onClick={() => {
            if (adding) closeAdd();
            else setAdding(true);
          }}
        />
      </div>
      {added.length > 0 && (
        <div className="dl-who-ate-guests" aria-label="Added guests">
          {added.map((guest) => (
            <span key={guest} className="dl-who-ate-guest">
              <span>{guest}</span>
              <IconButton
                icon={<X size={14} />}
                label={`Remove ${guest}`}
                variant="plain"
                size="sm"
                disabled={disabled}
                onClick={() => handleRemoveGuest(guest)}
              />
            </span>
          ))}
        </div>
      )}
      {canShowSubRatings && (
        <div className="dl-sub-ratings-trigger-row">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="dl-sub-ratings-toggle"
            aria-expanded={showSubRatings}
            disabled={disabled}
            onClick={() => setSubRatingsOpen((open) => !open)}
          >
            <span>{ratedCount > 0 ? `Individual ratings (${ratedCount})` : 'Individual ratings'}</span>
            <CaretDown
              size={14}
              aria-hidden="true"
              className="dl-sub-ratings-caret"
              data-open={showSubRatings ? 'true' : undefined}
            />
          </Button>
          {liveAverage !== null && (
            <span className="dl-sub-ratings-avg">Avg {formatDisplayRating(liveAverage)}/5</span>
          )}
        </div>
      )}
      <div className="dl-who-ate-disclosures">
        <CollapsibleRoot open={adding}>
          <Collapsible>
            <div className="dl-who-ate-add dl-who-ate-disclosure-inner">
              <TextField
                aria-label="Name"
                placeholder="Guest name (kept 1 week)"
                value={draft}
                maxLength={40}
                disabled={disabled}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitName();
                  }
                  if (e.key === 'Escape') {
                    // Close only this row, not the sheet around it.
                    e.stopPropagation();
                    closeAdd();
                  }
                }}
              />
              <Button variant="secondary" size="sm" disabled={disabled || !trimmed} onClick={commitName}>
                Add
              </Button>
            </div>
          </Collapsible>
        </CollapsibleRoot>
        <CollapsibleRoot open={showSubRatings}>
          <Collapsible>
            <div className="dl-who-ate-disclosure-inner">
              <div className="dl-sub-ratings" role="group" aria-label="Individual ratings">
                <p className="dl-sub-ratings-label">Leave blank to match everyone else.</p>
                <div className="dl-sub-ratings-list">
                  <AnimatePresence initial={false}>
                    {picked.map((person) => {
                      const current = lookupEaterRating(person, ratings);
                      return (
                        <motion.div
                          key={person}
                          layout={!reduceMotion}
                          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6, height: 0 }}
                          animate={{ opacity: 1, y: 0, height: 'auto' }}
                          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6, height: 0 }}
                          transition={{
                            layout: springs.snappy,
                            y: springs.snappy,
                            height: springs.snappy,
                            opacity: effects.snappy,
                          }}
                          className="dl-sub-rating-motion"
                        >
                          <div className="dl-sub-rating-row">
                            <span className="dl-sub-rating-name">{person}</span>
                            <div className="dl-sub-rating-btns" role="group" aria-label={`${person}'s rating`}>
                              {RATING_DEFINITIONS.map((def) => {
                                const isSelected = current === def.value;
                                return (
                                  <Button
                                    key={def.value}
                                    type="button"
                                    variant={isSelected ? 'primary' : 'secondary'}
                                    size="sm"
                                    disabled={disabled}
                                    selected={isSelected}
                                    aria-pressed={isSelected}
                                    aria-label={`Rate ${person} ${def.value} out of 5`}
                                    className="dl-sub-rating-btn"
                                    onClick={() => togglePersonRating(person, def.value)}
                                  >
                                    {def.value}
                                  </Button>
                                );
                              })}
                            </div>
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </div>
            </div>
          </Collapsible>
        </CollapsibleRoot>
      </div>
    </div>
  );
}

