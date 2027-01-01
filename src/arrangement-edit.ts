// The same Arrange contract used by desktop and mobile Studio.
import type { SongDocument } from 'songwalker-js';
import type { Edit } from './song-edit.ts';

export type Phrase = { id: string; name: string };
type Placement = {
    id: number; name: string; beat: number; end_beat: number; parent?: number; editable: boolean;
};
export type Arrangement = { end_beat: number; phrases: Phrase[]; placements: Placement[] };
export type ArrangementEdit = { source: string; phrase: string; placement: number; beat: number; edits: Edit[] };

type Request = { op: 'move'; placement: number; beat: number } | { op: 'place'; phrase: string; beat: number };
type ArrangeDocument = SongDocument & {
    arrangement(): Arrangement;
    edit_arrangement(request: Request): ArrangementEdit;
};

export function readArrangement(document: SongDocument): Arrangement {
    return (document as ArrangeDocument).arrangement();
}

export function editArrangement(document: SongDocument, subject: number | Phrase, beat: number): ArrangementEdit {
    return (document as ArrangeDocument).edit_arrangement(typeof subject === 'number'
        ? { op: 'move', placement: subject, beat }
        : { op: 'place', phrase: subject.id, beat });
}
