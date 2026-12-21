/** `n` bound-parameter marks for an IN list: "?, ?, ?". */
export const placeholders = (n: number) => Array.from({ length: n }, () => "?").join(", ");
