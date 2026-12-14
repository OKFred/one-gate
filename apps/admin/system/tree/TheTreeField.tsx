import { useState, type ReactNode } from 'react';
import { Box, IconButton, InputAdornment, Popover, TextField } from '@mui/material';
import { ArrowDropDown } from '@mui/icons-material';
import { SimpleTreeView, TreeItem } from '@mui/x-tree-view';
import { useFormErrorContext } from '@/hooks/useFormError';

export interface TreeOption<T extends number | string> {
  id: T;
  name: string;
  children?: TreeOption<T>[];
}

interface Props<T extends number | string> {
  field: string;
  label: string;
  rootLabel: string;
  selected?: T | null;
  text?: string | null;
  tree: TreeOption<T>[];
  disabled: boolean;
  onChange: (option: TreeOption<T> | null) => void;
}

export default function TheTreeField<T extends number | string>({
  field,
  label,
  rootLabel,
  selected,
  text,
  tree,
  disabled,
  onChange,
}: Props<T>) {
  const context = useFormErrorContext();
  const error = context?.fieldErrors[field];
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  function choose(option: TreeOption<T> | null) {
    context?.clearFieldError(field);
    onChange(option);
    setAnchor(null);
  }

  function render(node: TreeOption<T>): ReactNode {
    return (
      <TreeItem
        key={node.id}
        itemId={`option-${node.id}`}
        label={node.name}
        onClick={(event) => {
          event.stopPropagation();
          choose(node);
        }}
      >
        {node.children?.length ? node.children.map(render) : null}
      </TreeItem>
    );
  }

  return (
    <Box>
      <TextField
        fullWidth
        label={label}
        value={text ?? ''}
        disabled={disabled}
        error={Boolean(error)}
        helperText={error}
        onClick={(event) => {
          if (!disabled) setAnchor(event.currentTarget);
        }}
        slotProps={{
          input: {
            readOnly: true,
            endAdornment: (
              <InputAdornment position="end">
                <IconButton size="small" disabled={disabled} aria-label={label}>
                  <ArrowDropDown />
                </IconButton>
              </InputAdornment>
            ),
          },
        }}
      />
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Box sx={{ p: 1, minWidth: 260, maxHeight: 320, overflowY: 'auto' }}>
          <SimpleTreeView selectedItems={selected == null ? '__root__' : `option-${selected}`}>
            <TreeItem itemId="__root__" label={rootLabel} onClick={() => choose(null)} />
            {tree.map(render)}
          </SimpleTreeView>
        </Box>
      </Popover>
    </Box>
  );
}
