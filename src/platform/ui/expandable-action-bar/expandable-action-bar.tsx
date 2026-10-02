// Adapted from Spectrum UI registry; source and license: vendor/spectrum-ui.
"use client";
// beui.dev/components/blocks/expandable-action-bar

import { LayoutGroup, motion, type Transition, useReducedMotion } from "motion/react";
import {
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useDismiss } from "./use-dismiss";
import { useHoverGesture } from "./use-hover-gesture";
import { useTapGesture } from "./use-tap-gesture";
import { cn } from "@/platform/utils";

import s from "./expandable-action-bar.module.css";

export type ExpandableActionBarSize = "sm" | "md";

export type ExpandableActionBarItem = {
  id: string;
  ariaLabel?: string;
  title?: string;
  pressed?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  hasPopup?: "dialog";
  popupOpen?: boolean;
  label: ReactNode;
  icon: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
  badge?: ReactNode;
  shortcut?: ReactNode;
};

export type ExpandableActionBarClassNames = {
  root?: string;
  track?: string;
  item?: string;
  activeItem?: string;
  icon?: string;
  label?: string;
  badge?: string;
  shortcut?: string;
};

export interface ExpandableActionBarProps {
  items: ExpandableActionBarItem[];
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  activeId?: string;
  onAction?: (item: ExpandableActionBarItem) => void;
  size?: ExpandableActionBarSize;
  /**
   * Expand when a pointer that hovers rests on the bar. Default true. It also
   * governs the touch equivalent: with no hover to reveal the labels, the
   * first tap expands the bar and runs no action, and the second one acts.
   * Set false to make every tap and click act immediately.
   */
  expandOnHover?: boolean;
  expandOnFocus?: boolean;
  collapseDelay?: number;
  className?: string;
  classNames?: ExpandableActionBarClassNames;
  dismissIgnore?: (target: Element) => boolean;
  renderItem?: (item: ExpandableActionBarItem, state: { expanded: boolean; active: boolean }) => ReactNode;
}

const ITEM_TRANSITION: Transition = {
  type: "spring",
  stiffness: 460,
  damping: 34,
  mass: 0.62,
};

const LABEL_TRANSITION: Transition = {
  type: "spring",
  stiffness: 380,
  damping: 32,
  mass: 0.7,
};

function useControllableExpanded({
  expanded,
  defaultExpanded,
  onExpandedChange,
}: {
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded ?? false);
  const isControlled = expanded !== undefined;
  const value = expanded ?? internalExpanded;

  const setValue = useCallback(
    (next: boolean) => {
      if (!isControlled) setInternalExpanded(next);
      onExpandedChange?.(next);
    },
    [isControlled, onExpandedChange],
  );

  return [value, setValue] as const;
}

export function ExpandableActionBar({
  items,
  expanded,
  defaultExpanded = false,
  onExpandedChange,
  activeId,
  onAction,
  size = "md",
  expandOnHover = true,
  expandOnFocus = true,
  collapseDelay = 90,
  className,
  classNames,
  renderItem,
  dismissIgnore,
}: ExpandableActionBarProps) {
  const reduce = useReducedMotion();
  const layoutId = useId();
  const [isExpanded, setIsExpanded] = useControllableExpanded({
    expanded,
    defaultExpanded,
    onExpandedChange,
  });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  // Set by the tap that expands the bar, and the reason the outside-tap
  // dismisser exists at all — a hovering pointer has its own way out.
  const [tapExpanded, setTapExpanded] = useState(false);
  const collapseTimer = useRef<number | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  // What the last gesture on an action was, and whether the bar was already
  // expanded when it started. A click reports neither.
  const tap = useTapGesture<boolean>();
  const hover = useHoverGesture();

  const clearCollapseTimer = useCallback(() => {
    if (collapseTimer.current) window.clearTimeout(collapseTimer.current);
    collapseTimer.current = null;
  }, []);

  const open = useCallback(() => {
    clearCollapseTimer();
    setIsExpanded(true);
  }, [clearCollapseTimer, setIsExpanded]);

  const close = useCallback(() => {
    clearCollapseTimer();
    const timer = window.setTimeout(() => {
      if (trackRef.current?.contains(document.activeElement)) return;
      setIsExpanded(false);
      setHoveredId(null);
      setTapExpanded(false);
    }, collapseDelay);
    collapseTimer.current = timer;
  }, [clearCollapseTimer, collapseDelay, setIsExpanded]);

  useEffect(() => clearCollapseTimer, [clearCollapseTimer]);

  // A collapse from outside takes the labels with it, so the arm the tap that
  // expanded the bar left behind has to go too — otherwise the next tap runs
  // an action whose label nobody can read. Only on the way down from expanded:
  // a controlled bar that declined to expand at all keeps its arm, which is
  // what lets its second tap act.
  const wasExpanded = useRef(isExpanded);
  useEffect(() => {
    if (wasExpanded.current && !isExpanded) setTapExpanded(false);
    wasExpanded.current = isExpanded;
  }, [isExpanded]);

  // A finger never hovers and Safari does not focus a button on tap, so a bar a
  // tap expanded would have nothing to close it. The tap that lands elsewhere
  // stands in for the pointer leaving — and it is consumed rather than passed
  // through, because the labelled bar is exactly the kind of surface people
  // dismiss by tapping just past it, over whatever control is there.
  useDismiss(tapExpanded && isExpanded, close, trackRef, {
    behavior: "consume",
    ignore: dismissIgnore,
  });

  const onRootPointerEnter = (event: PointerEvent<HTMLDivElement>) => {
    // The gesture is told about every enter, `expandOnHover` or not: it is
    // what the matching leave is read against.
    if (hover.enter(event) && expandOnHover) open();
  };

  const onRootPointerLeave = (event: PointerEvent<HTMLDivElement>) => {
    if (!hover.leave(event)) return;
    setHoveredId(null);
    if (expandOnHover) close();
  };

  const onRootFocus = () => {
    if (expandOnFocus) open();
  };

  const onRootBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node) && expandOnFocus) {
      close();
    }
  };

  const activeItemId = activeId ?? items.find((item) => item.active)?.id;
  const highlightId = hoveredId ?? activeItemId;

  return (
    <LayoutGroup id={layoutId}>
      <motion.div
        layout={reduce ? false : "size"}
        role="toolbar"
        aria-label="阅读操作"
        data-expanded={isExpanded}
        // Pointer events, not the mouse pair: a tap fires compatibility
        // mouseenter/mouseleave that carry no pointerType, and the bar growing
        // under a stationary finger fired the leave before the click ever
        // landed — so one tap expanded, collapsed and ran nothing.
        onPointerEnter={onRootPointerEnter}
        onPointerLeave={onRootPointerLeave}
        onFocus={onRootFocus}
        onBlur={onRootBlur}
        transition={reduce ? { duration: 0 } : ITEM_TRANSITION}
        className={cn(s.root, classNames?.root, className)}
      >
        <motion.div
          ref={trackRef}
          layout={reduce ? false : "size"}
          className={cn(
            // Labelled actions can outgrow the space the bar sits in — the pill
            // stays inside it and scrolls its rail rather than running off the
            // edge, where the last action is unreachable.
            s.track,
            s[size],
            classNames?.track,
          )}
          transition={reduce ? { duration: 0 } : ITEM_TRANSITION}
        >
          {items.map((item) => {
            const isActive = item.active || activeId === item.id;
            const isHighlighted = highlightId === item.id;

            return (
              <motion.button
                key={item.id}
                ref={item.buttonRef}
                data-action-id={item.id}
                aria-label={item.ariaLabel ?? (typeof item.label === "string" ? item.label : undefined)}
                aria-pressed={item.pressed}
                aria-haspopup={item.hasPopup}
                aria-expanded={item.popupOpen}
                layout={reduce ? false : "position"}
                type="button"
                disabled={item.disabled}
                title={item.title ?? (typeof item.label === "string" ? item.label : undefined)}
                onPointerEnter={(event: PointerEvent<HTMLButtonElement>) => {
                  if (!hover.enter(event)) return;
                  clearCollapseTimer();
                  setHoveredId(item.id);
                }}
                onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
                  tap.start(event, isExpanded);
                }}
                // A gesture the platform takes away sends no click, and a key
                // press starts an activation that never had a pointer behind
                // it: either one would otherwise leave the finger in place for
                // the next click to spend.
                onPointerCancel={tap.drop}
                onKeyDown={tap.drop}
                onClick={(event) => {
                  // 键盘激活后留住焦点，方便连续操作与返回弹窗。
                  const gesture = tap.take();
                  if (gesture) event.currentTarget.blur();
                  // Nothing reveals the labels to a finger, so the first tap
                  // expands the bar and the next one runs the action. The bar
                  // state is read from the gesture's start: a browser that
                  // focuses the button on contact expands it mid-tap, and that
                  // first tap would otherwise fire the action it was meant to
                  // reveal. `tapExpanded` arms the second tap, so a controlled
                  // bar that declines to expand still runs the action rather
                  // than swallowing every tap.
                  const firstTap =
                    gesture !== null &&
                    gesture.pointerType !== "mouse" &&
                    !gesture.state &&
                    !tapExpanded;
                  if (firstTap && expandOnHover) {
                    setTapExpanded(true);
                    open();
                    setHoveredId(item.id);
                    return;
                  }
                  item.onClick?.();
                  onAction?.(item);
                }}
                whileTap={reduce || item.disabled ? undefined : { scale: 0.96 }}
                transition={reduce ? { duration: 0 } : ITEM_TRANSITION}
                className={cn(
                  s.item,
                  isHighlighted && s.highlighted,
                  classNames?.item,
                  isActive && s.active,
                  isActive && classNames?.activeItem,
                )}
              >
                {isHighlighted ? (
                  <motion.span
                    layoutId="action-bar-highlight"
                    className={s.highlight}
                    transition={reduce ? { duration: 0 } : ITEM_TRANSITION}
                  />
                ) : null}

                {renderItem ? (
                  renderItem(item, { expanded: isExpanded, active: isActive })
                ) : (
                  <>
                    <span
                      className={cn(
                        s.icon,
                        classNames?.icon,
                      )}
                    >
                      {item.icon}
                    </span>

                    <motion.span
                      aria-hidden={!isExpanded}
                      animate={
                        reduce
                          ? {
                              width: isExpanded ? "auto" : 0,
                              opacity: isExpanded ? 1 : 0,
                              marginLeft: isExpanded ? 8 : 0,
                              x: 0,
                              filter: "blur(0px)",
                            }
                          : {
                              width: isExpanded ? "auto" : 0,
                              opacity: isExpanded ? 1 : 0,
                              x: isExpanded ? 0 : -4,
                              marginLeft: isExpanded ? 8 : 0,
                              filter: isExpanded ? "blur(0px)" : "blur(3px)",
                            }
                      }
                      transition={reduce ? { duration: 0 } : LABEL_TRANSITION}
                      className={cn(
                        s.label,
                        classNames?.label,
                      )}
                    >
                      {item.label}
                    </motion.span>

                    {item.shortcut ? (
                      <motion.span
                        aria-hidden={!isExpanded}
                        animate={{
                          width: isExpanded ? "auto" : 0,
                          opacity: isExpanded ? 1 : 0,
                          marginLeft: isExpanded ? 4 : 0,
                        }}
                        transition={reduce ? { duration: 0 } : LABEL_TRANSITION}
                        className={cn(
                          s.shortcut,
                          classNames?.shortcut,
                        )}
                      >
                        {item.shortcut}
                      </motion.span>
                    ) : null}

                    {item.badge ? (
                      <span
                        className={cn(
                          s.badge,
                          !isExpanded && s.badgeCollapsed,
                          classNames?.badge,
                        )}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </>
                )}
              </motion.button>
            );
          })}
        </motion.div>
      </motion.div>
    </LayoutGroup>
  );
}

export function useExpandableActionBar(items: ExpandableActionBarItem[]) {
  const [expanded, setExpanded] = useState(false);
  const [activeId, setActiveId] = useState(items[0]?.id);

  const activeItem = useMemo(
    () => items.find((item) => item.id === activeId),
    [activeId, items],
  );

  return useMemo(
    () => ({ expanded, setExpanded, activeId, setActiveId, activeItem }),
    [activeId, activeItem, expanded],
  );
}
