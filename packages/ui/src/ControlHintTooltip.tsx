import { Slot } from "radix-ui";
import {
  cloneElement,
  createContext,
  useContext,
  type ReactElement,
  isValidElement,
  useCallback,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import { cn } from "@/components/lib/utils.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip.js";
import { ControlShortcutBadge } from "@/ControlShortcutBadge.js";

interface ControlHintTooltipProps {
  children: ReactNode;
  title: ReactNode;
  description?: string;
  shortcut?: string;
  standalone?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: ComponentProps<typeof TooltipContent>["side"];
  align?: ComponentProps<typeof TooltipContent>["align"];
  sideOffset?: ComponentProps<typeof TooltipContent>["sideOffset"];
  /** 与视口边缘的最小间距；默认 0，提示可以贴边。 */
  collisionPadding?: ComponentProps<typeof TooltipContent>["collisionPadding"];
  className?: string;
  triggerClassName?: string;
  triggerRef?: Ref<HTMLElement>;
}

type TriggerChildProps = {
  className?: string;
  ref?: Ref<HTMLElement>;
};

function setRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) {
    return;
  }
  if (typeof ref === "function") {
    ref(value);
    return;
  }
  ref.current = value;
}

export function ControlHintTooltip({
  children,
  title,
  description,
  shortcut,
  standalone = false,
  open,
  onOpenChange,
  side = "top",
  align = "center",
  sideOffset = 2,
  collisionPadding,
  className,
  triggerClassName,
  triggerRef,
}: ControlHintTooltipProps) {
  const isTriggerElement = isValidElement<TriggerChildProps>(children);
  const childRef = isTriggerElement ? children.props.ref : undefined;
  // Radix Tooltip/Dropdown/Popper asChild triggers setState during ref changes. The callback ref
  // identity must stay stable or every render detaches/reattaches the ref in an update loop.
  const composedTriggerRef = useCallback(
    (value: HTMLElement | null) => {
      setRef(childRef, value);
      setRef(triggerRef, value);
    },
    [childRef, triggerRef],
  );
  const trigger = isTriggerElement ? (
    cloneElement(children, {
      // An extra wrapping span used to split events and refs across DOM nodes when Radix
      // Tooltip/Select/Popover stack asChild, crashing SlotClone's render stack. Merge into the real trigger.
      className: cn("shrink-0", children.props.className, triggerClassName),
      ref: composedTriggerRef,
    })
  ) : (
    <span
      ref={triggerRef as Ref<HTMLSpanElement>}
      className={cn("inline-flex shrink-0", triggerClassName)}
    >
      {children}
    </span>
  );

  // Large sessions render one ControlHintTooltip per message action; a Provider each would
  // grow the Radix context tree with message count. A single shared Provider lives in Root.
  const tooltip = (
    <Tooltip open={open} onOpenChange={onOpenChange}>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent
        align={align}
        side={side}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          description
            ? "max-w-72 flex-col items-start gap-1.5 px-3 py-2 text-left"
            : "max-w-[min(28rem,calc(100vw-1rem))] items-center gap-2 px-2.5 py-1 text-left has-data-[slot=kbd]:pr-1",
          className,
        )}
      >
        {description ? (
          <div className="flex w-full items-start justify-between gap-3">
            <span className="text-ui-sm font-medium leading-4 text-tooltip-foreground">
              {title}
            </span>
            {shortcut ? <ControlShortcutBadge>{shortcut}</ControlShortcutBadge> : null}
          </div>
        ) : (
          // Hints without a description used to be squeezed by max-w-xs plus nowrap, clipping long
          // text. Short hints keep their intrinsic width, wrap naturally past the safe viewport
          // width; explicit wrapping is reserved for structured hints.
          <span className="text-ui-sm font-medium whitespace-pre-line break-words text-tooltip-foreground">
            {title}
          </span>
        )}
        {description ? (
          <span className="max-w-64 text-ui-sm/relaxed text-tooltip-foreground/80">
            {description}
          </span>
        ) : null}
        {!description && shortcut ? <ControlShortcutBadge>{shortcut}</ControlShortcutBadge> : null}
      </TooltipContent>
    </Tooltip>
  );

  // A few components must render outside Root (SSR/unit tests); wrappers add the Provider on
  // demand so business code never re-composes Tooltip primitives and list rows reuse one context.
  return standalone ? <TooltipProvider>{tooltip}</TooltipProvider> : tooltip;
}

const SidebarTooltipContext = createContext(false);

export function SidebarTooltipProvider({ children }: { children: ReactNode }) {
  // 侧栏原先继承全局零延迟，且连续划过按钮会跳过等待；在边界统一配置，每个提示都等待 300ms。
  return (
    <SidebarTooltipContext.Provider value>
      <TooltipProvider
        delayDuration={300}
        skipDelayDuration={0}
        alwaysDelay
        disableHoverableContent
      >
        {children}
      </TooltipProvider>
    </SidebarTooltipContext.Provider>
  );
}

/** 原生 title 无法配置延迟；只在侧栏范围内替换，复用组件在其它页面的行为不变。 */
export function SidebarNativeTooltip({
  children,
  ...triggerProps
}: Omit<ComponentProps<typeof Slot.Root>, "children"> & {
  children: ReactElement<{ title?: string; disabled?: boolean; className?: string }>;
}) {
  const inSidebar = useContext(SidebarTooltipContext);
  if (!inSidebar || !children.props.title)
    return <Slot.Root {...triggerProps}>{children}</Slot.Root>;
  const trigger = cloneElement(children, { title: undefined });
  return (
    <ControlHintTooltip
      title={children.props.title}
      // 原生标题所在元素可能需要收缩；不能继承图标按钮提示的 shrink-0。
      triggerClassName={cn("shrink", children.props.className)}
    >
      {/* 菜单/树行的 asChild 会把事件和 ref 注入这个适配层，必须通过 Slot 合并回真实触发器。 */}
      {children.props.disabled ? (
        <span className="block min-w-0">
          <Slot.Root {...triggerProps}>{trigger}</Slot.Root>
        </span>
      ) : (
        <Slot.Root {...triggerProps}>{trigger}</Slot.Root>
      )}
    </ControlHintTooltip>
  );
}
