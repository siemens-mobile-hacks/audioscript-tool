import { Location } from '#src/lang/cLexer.js';

export type Expr =
	| { kind: 'number'; value: number; loc: Location }
	| { kind: 'ident'; name: string; loc: Location }
	| { kind: 'unary'; op: string; operand: Expr; loc: Location }
	| { kind: 'binary'; op: string; left: Expr; right: Expr; loc: Location }
	| { kind: 'call'; callee: string; args: Expr[]; loc: Location }
	| { kind: 'cast'; type: string; operand: Expr; loc: Location };

export type Designator =
	| { kind: 'field'; name: string; loc: Location }
	| { kind: 'index'; index: Expr; loc: Location };

export type Initializer =
	| { kind: 'expr'; expr: Expr; loc: Location }
	| { kind: 'list'; items: { designators: Designator[]; value: Initializer }[]; loc: Location };

export type Stmt =
	| { kind: 'expr'; expr: Expr; loc: Location }
	| { kind: 'switch'; selector: Expr; body: Stmt[]; loc: Location }
	| { kind: 'case'; value: Expr; loc: Location }
	| { kind: 'default'; loc: Location }
	| { kind: 'break'; loc: Location }
	| { kind: 'block'; body: Stmt[]; loc: Location };

export interface TypeName {
	// uint16_t, void, ...
	name: string;
	isConst: boolean;
}

export interface Param {
	type: TypeName;
	name: string;
	loc: Location;
}

export type Decl =
	| { kind: 'define'; name: string; value: Expr; loc: Location }
	| { kind: 'enum'; members: { name: string; value?: Expr; loc: Location }[]; loc: Location }
	| { kind: 'variable'; isStatic: boolean; type: TypeName; name: string; array: boolean; init?: Initializer; loc: Location }
	| { kind: 'function'; isStatic: boolean; isInline: boolean; name: string; params: Param[]; body: Stmt[]; loc: Location }
	// HEADER({ .field = value, ... });
	| { kind: 'header'; init: Initializer; loc: Location };
