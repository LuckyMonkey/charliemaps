/** Extract the ridden part of a trip's compressed departure-to-departure offsets. */
export function stopOffsets(times: number[], tripStart: number, first: number, last: number): number[] {
  const offsets = [0];
  for (let k = first; k <= last; k++) offsets.push(offsets[offsets.length - 1] + times[tripStart + k]);
  return offsets;
}
