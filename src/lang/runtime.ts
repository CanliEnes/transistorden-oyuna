/**
 * RV32I has no multiply or divide instruction, so these routines do it with
 * shifts, additions and subtractions. They only touch a0..a4.
 */
export const RUNTIME: Readonly<Record<string, string>> = {
  // a0 = a0 * a1, one bit of a1 per round
  __mul: `
__mul:
  mv a2, a0
  li a0, 0
__mul_loop:
  andi a3, a1, 1
  beqz a3, __mul_skip
  add a0, a0, a2
__mul_skip:
  slli a2, a2, 1
  srli a1, a1, 1
  bnez a1, __mul_loop
  ret`,
  // a0 = a0 / a1, rounded towards zero; dividing by zero gives -1 like the RISC-V instruction would
  __div: `
__div:
  beqz a1, __div_zero
  xor a4, a0, a1
  bge a0, zero, __div_a
  neg a0, a0
__div_a:
  bge a1, zero, __div_b
  neg a1, a1
__div_b:
  li a2, 0
  li a3, 1
__div_grow:
  bgeu a1, a0, __div_loop
  blt a1, zero, __div_loop
  slli a1, a1, 1
  slli a3, a3, 1
  j __div_grow
__div_loop:
  bltu a0, a1, __div_next
  sub a0, a0, a1
  or a2, a2, a3
__div_next:
  srli a1, a1, 1
  srli a3, a3, 1
  bnez a3, __div_loop
  mv a0, a2
  bge a4, zero, __div_end
  neg a0, a0
__div_end:
  ret
__div_zero:
  li a0, -1
  ret`,
  // a0 = a0 % a1, with the sign of a0; a0 stays as it is when a1 is zero
  __mod: `
__mod:
  beqz a1, __mod_end
  mv a4, a0
  bge a0, zero, __mod_a
  neg a0, a0
__mod_a:
  bge a1, zero, __mod_b
  neg a1, a1
__mod_b:
  mv a2, a1
__mod_grow:
  bgeu a1, a0, __mod_loop
  blt a1, zero, __mod_loop
  slli a1, a1, 1
  j __mod_grow
__mod_loop:
  bltu a0, a1, __mod_next
  sub a0, a0, a1
__mod_next:
  srli a1, a1, 1
  bgeu a1, a2, __mod_loop
  bge a4, zero, __mod_end
  neg a0, a0
__mod_end:
  ret`,
};
